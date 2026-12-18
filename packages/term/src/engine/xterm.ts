// XtermEngine: the TerminalEngine over xterm.js 6 (D-02, TRD §4.2).
// - Renderer: WebGL by default. On `webglcontextlost` the WebGL addon is disposed (xterm falls back to its DOM
//   renderer) and WebGL is tried again the next time the terminal gets focus. `renderer: "dom"` never loads WebGL.
// - Size: a ResizeObserver on the element refits on the next animation frame, at most once per frame, and never
//   because of output.
// - Unicode: the grapheme addon ("15-graphemes") so emoji ZWJ sequences, flags, skin tones and combining marks take
//   the cells they should; CJK is wide.
// - Ligatures: the ligatures addon is loaded only while enabled (it costs performance). In a WebView it cannot read
//   the font file, so it uses its fallback ligature list with `font-feature-settings: "calt"`.
// - Right-to-left text: runs of Arabic, Hebrew, ... are joined so the renderer shapes them and draws them right to
//   left (see bidi.ts). Draw time only; the buffer keeps the logical order.
// - Input leaves as UTF-8 bytes; output is written as bytes and acknowledged from xterm's write callback.
/// <reference path="./modules.d.ts" />
import "@xterm/xterm/css/xterm.css";
import { FitAddon } from "@xterm/addon-fit";
import { ImageAddon } from "@xterm/addon-image";
import { installRtlFont, rtlRuns } from "./bidi";
import { selectionHtml } from "./selectionHtml";
import type { LigaturesAddon } from "@xterm/addon-ligatures";
import { SearchAddon } from "@xterm/addon-search";
import { UnicodeGraphemesAddon } from "@xterm/addon-unicode-graphemes";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { type IDisposable, type ILink, type ILinkProvider, type IMarker, Terminal } from "@xterm/xterm";
import { LIGATURE_FEATURES, toXtermOptions } from "./options";
import { type RendererLease, RendererController } from "./renderer";
import {
  type BufferPoint,
  type DecorationSpec,
  type Disposable,
  type EngineDecoration,
  type EngineMarker,
  IMAGE_LIMITS,
  type EngineOptions,
  type EngineSize,
  type LinkHandlers,
  type Renderer,
  type SearchOptions,
  type SearchResults,
  type TerminalEngine,
} from "./types";

const encoder = new TextEncoder();

function binaryToBytes(data: string): Uint8Array {
  const bytes = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) bytes[i] = data.charCodeAt(i) & 0xff;
  return bytes;
}

type Listener<T> = (value: T) => void;

class Emitter<T> {
  private listeners = new Set<Listener<T>>();
  on(listener: Listener<T>): Disposable {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  }
  fire(value: T): void {
    for (const listener of this.listeners) listener(value);
  }
  clear(): void {
    this.listeners.clear();
  }
}

export class XtermEngine implements TerminalEngine {
  private readonly term: Terminal;
  private readonly fitAddon = new FitAddon();
  private readonly searchAddon = new SearchAddon({ highlightLimit: 2000 });
  private webgl: WebglAddon | null = null;
  private readonly renderers: RendererController;
  private ligatures: LigaturesAddon | null = null;
  private images: ImageAddon | null = null;
  private options: EngineOptions;
  private element: HTMLElement | null = null;
  private observer: ResizeObserver | null = null;
  private frame = 0;
  private disposed = false;
  private readonly subscriptions: IDisposable[] = [];
  private linkHandlers: LinkHandlers | null = null;
  private pathProvider: IDisposable | null = null;
  private readonly resize = new Emitter<EngineSize>();
  private readonly focusChange = new Emitter<boolean>();
  private readonly searchResults = new Emitter<SearchResults>();

  constructor(options: EngineOptions) {
    this.options = options;
    this.renderers = new RendererController({ create: () => this.createWebgl() });
    this.renderers.setWanted(options.renderer === "webgl");
    this.term = new Terminal({
      ...toXtermOptions(options),
      allowProposedApi: true,
      allowTransparency: false,
      // The scrollbar shows marks for prompts, failed commands and search hits.
      overviewRuler: { width: 10 },
      drawBoldTextInBrightColors: false,
      rightClickSelectsWord: false,
      linkHandler: {
        allowNonHttpProtocols: true,
        activate: (event, text) => this.linkHandlers?.activate({ kind: "osc8", text }, event),
        hover: (event, text) => this.linkHandlers?.hover({ kind: "osc8", text }, event),
        leave: () => this.linkHandlers?.leave(),
      },
    });
    this.term.loadAddon(this.fitAddon);
    this.term.loadAddon(this.searchAddon);
    this.term.loadAddon(new UnicodeGraphemesAddon());
    this.term.unicode.activeVersion = "15-graphemes";
    this.setImages(options.images);
    this.term.loadAddon(
      new WebLinksAddon((event, uri) => this.linkHandlers?.activate({ kind: "url", text: uri }, event), {
        hover: (event, text) => this.linkHandlers?.hover({ kind: "url", text }, event),
        leave: () => this.linkHandlers?.leave(),
      }),
    );
    this.subscriptions.push(
      this.searchAddon.onDidChangeResults(({ resultIndex, resultCount }) =>
        this.searchResults.fire({ index: resultIndex, count: resultCount }),
      ),
      this.term.onResize(() => this.resize.fire(this.size())),
    );
  }

  get cols(): number {
    return this.term.cols;
  }

  get rows(): number {
    return this.term.rows;
  }

  get renderer(): Renderer {
    return this.webgl ? "webgl" : "dom";
  }

  get bracketedPaste(): boolean {
    return this.term.modes.bracketedPasteMode;
  }

  get alternateScreen(): boolean {
    return this.term.buffer.active.type === "alternate";
  }

  get mouseReporting(): boolean {
    return this.term.modes.mouseTrackingMode !== "none";
  }

  cellAt(clientX: number, clientY: number): BufferPoint | null {
    const screen = this.element?.querySelector<HTMLElement>(".xterm-screen");
    const cell = (
      this.term as unknown as {
        _core?: { _renderService?: { dimensions?: { css?: { cell?: { width: number; height: number } } } } };
      }
    )._core?._renderService?.dimensions?.css?.cell;
    if (!screen || !cell || cell.width <= 0 || cell.height <= 0) return null;
    const rect = screen.getBoundingClientRect();
    const col = Math.floor((clientX - rect.left) / cell.width);
    const row = Math.floor((clientY - rect.top) / cell.height);
    if (col < 0 || row < 0 || row >= this.term.rows) return null;
    return { x: Math.min(col, this.term.cols - 1), line: this.term.buffer.active.viewportY + row };
  }

  get cursor(): BufferPoint {
    const buffer = this.term.buffer.active;
    return { x: buffer.cursorX, line: buffer.baseY + buffer.cursorY };
  }

  get viewportLine(): number {
    return this.term.buffer.active.viewportY;
  }

  get bufferLength(): number {
    return this.term.buffer.active.length;
  }

  get imagesActive(): boolean {
    return this.images !== null;
  }

  /** The xterm instance, for tests and for addons the app may add later. */
  get xterm(): Terminal {
    return this.term;
  }

  mount(element: HTMLElement): void {
    this.element = element;
    this.term.open(element);
    this.term.registerCharacterJoiner(rtlRuns);
    // The WebGL atlas keeps the glyphs it drew before the font loaded: draw them again once it has.
    void installRtlFont().then(() => {
      if (this.disposed) return;
      this.term.clearTextureAtlas();
      this.term.refresh(0, this.term.rows - 1);
    });
    this.renderers.mount();
    if (this.options.ligatures) this.setLigatures(true);
    this.fit();
    const textarea = this.term.textarea;
    if (textarea) {
      const onFocus = () => {
        this.focusChange.fire(true);
        this.renderers.retry();
      };
      const onBlur = () => this.focusChange.fire(false);
      textarea.addEventListener("focus", onFocus);
      textarea.addEventListener("blur", onBlur);
      this.subscriptions.push({
        dispose: () => {
          textarea.removeEventListener("focus", onFocus);
          textarea.removeEventListener("blur", onBlur);
        },
      });
    }
    this.observer = new ResizeObserver(() => this.scheduleFit());
    this.observer.observe(element);
    // The grid also depends on the cell size, which changes without the element changing: the first measurement
    // lands after the first resize callback (that fit found no cell size yet and the terminal kept its starting
    // grid, taller than the pane), a web font finishes loading, the display scale changes (moving to full screen or
    // another screen). Each of those left rows below the pane's edge. xterm reports it only internally.
    const renderService = (
      this.term as unknown as {
        _core?: { _renderService?: { onDimensionsChange?: (listener: () => void) => Disposable } };
      }
    )._core?._renderService;
    const dimensions = renderService?.onDimensionsChange?.(() => this.scheduleFit());
    if (dimensions) this.subscriptions.push(dimensions);
    const fonts = typeof document !== "undefined" ? document.fonts : undefined;
    if (fonts) {
      const onFonts = () => this.scheduleFit();
      fonts.addEventListener("loadingdone", onFonts);
      this.subscriptions.push({ dispose: () => fonts.removeEventListener("loadingdone", onFonts) });
    }
    // Scrolling with the wheel or a trackpad keeps the cursor solid until the scrolling stops.
    const onWheel = () => this.holdCursorSteady(900);
    element.addEventListener("wheel", onWheel, { passive: true });
    this.subscriptions.push({ dispose: () => element.removeEventListener("wheel", onWheel) });
  }

  /** Called by the RendererController when the pane should hold a WebGL context. */
  private createWebgl(): RendererLease | null {
    if (this.disposed || !this.element) return null;
    try {
      const addon = new WebglAddon();
      const lease: RendererLease = {
        dispose: () => {
          if (this.webgl === addon) this.webgl = null;
          addon.dispose();
        },
      };
      // Fall back to the DOM renderer now; try WebGL again on the next focus.
      addon.onContextLoss(() => this.renderers.contextLost(lease));
      this.term.loadAddon(addon);
      this.webgl = addon;
      return lease;
    } catch {
      // No WebGL2 (blocklisted GPU, headless without GL): stay on the DOM renderer.
      this.webgl = null;
      return null;
    }
  }

  /** Loads or unloads the image addon (Sixel, iTerm2 inline images) with the memory limits. */
  private setImages(enabled: boolean): void {
    if (enabled && !this.images) {
      const addon = new ImageAddon({
        enableSizeReports: true,
        pixelLimit: IMAGE_LIMITS.pixelLimit,
        storageLimit: IMAGE_LIMITS.storageLimit,
        sixelSupport: true,
        sixelScrolling: true,
        sixelSizeLimit: IMAGE_LIMITS.sixelSizeLimit,
        iipSupport: true,
        iipSizeLimit: IMAGE_LIMITS.iipSizeLimit,
        showPlaceholder: true,
      });
      try {
        this.term.loadAddon(addon);
        this.images = addon;
      } catch (error) {
        // The addon compiles WebAssembly; a policy or runtime that refuses it must not take the terminal down.
        addon.dispose();
        console.warn("Inline images are unavailable:", error);
      }
    } else if (!enabled && this.images) {
      this.images.dispose();
      this.images = null;
    }
  }

  setVisible(visible: boolean): void {
    this.renderers.setVisible(visible);
  }

  onViewportChange(listener: () => void): Disposable {
    const render = this.term.onRender(() => listener());
    const scroll = this.term.onScroll(() => listener());
    return {
      dispose: () => {
        render.dispose();
        scroll.dispose();
      },
    };
  }

  grid(): { cellWidth: number; cellHeight: number; left: number; top: number } | null {
    const screen = this.element?.querySelector<HTMLElement>(".xterm-screen");
    if (!this.element || !screen || this.term.rows === 0) return null;
    const box = this.element.getBoundingClientRect();
    const rect = screen.getBoundingClientRect();
    return {
      cellWidth: rect.width / this.term.cols,
      cellHeight: rect.height / this.term.rows,
      left: rect.left - box.left,
      top: rect.top - box.top,
    };
  }

  private ligaturesWanted = false;

  /** Loads the ligatures addon on demand (its 200 KB load only when the setting is on). */
  private setLigatures(enabled: boolean): void {
    this.ligaturesWanted = enabled;
    if (enabled && !this.ligatures && this.element) {
      void import("@xterm/addon-ligatures/lib/addon-ligatures.mjs").then(({ LigaturesAddon: Addon }) => {
        if (this.disposed || !this.ligaturesWanted || this.ligatures) return;
        const addon = new Addon({ fontFeatureSettings: LIGATURE_FEATURES });
        this.term.loadAddon(addon);
        this.ligatures = addon;
        // The WebGL atlas picks up font features only when (re)activated after the ligatures addon.
        if (this.webgl) this.renderers.rebuild();
        this.term.refresh(0, this.term.rows - 1);
      });
    } else if (!enabled && this.ligatures) {
      this.ligatures.dispose();
      this.ligatures = null;
      this.term.refresh(0, this.term.rows - 1);
    }
  }

  /** Whether the ligatures addon is active (tests). */
  get ligaturesActive(): boolean {
    return this.ligatures !== null;
  }

  write(bytes: Uint8Array, onDone?: () => void): void {
    if (this.disposed) return;
    this.holdCursorSteady();
    this.term.write(bytes, onDone);
  }

  private blinkSuspended = false;
  private blinkTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * A blinking cursor is hidden half of the time, and while the screen keeps changing (an agent's live voice
   * input, scrolling through output) that reads as a cursor that jumps or goes missing. So the cursor stays solid
   * while output arrives or the user scrolls, and blinks again once things are quiet.
   */
  private holdCursorSteady(quietMs = 800): void {
    if (!this.options.cursorBlink) return;
    if (!this.blinkSuspended) {
      this.blinkSuspended = true;
      this.term.options.cursorBlink = false;
    }
    if (this.blinkTimer) clearTimeout(this.blinkTimer);
    this.blinkTimer = setTimeout(() => {
      this.blinkTimer = null;
      this.blinkSuspended = false;
      if (!this.disposed) this.term.options.cursorBlink = this.options.cursorBlink;
    }, quietMs);
  }

  /** Refits on the next animation frame, at most once per frame. */
  private scheduleFit(): void {
    if (this.frame || this.disposed) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.fit();
    });
  }

  fit(): void {
    if (this.disposed || !this.element || this.element.clientWidth === 0 || this.element.clientHeight === 0) return;
    const proposed = this.fitAddon.proposeDimensions();
    if (!proposed || !Number.isFinite(proposed.cols) || !Number.isFinite(proposed.rows)) return;
    // The fit addon measures the element's border box (the app sets `box-sizing: border-box` everywhere), so the
    // element's own padding counted as room for text: up to a row too many at the bottom and a few columns at the
    // right, cut off by the pane's edge. Take the padding back out.
    const style = getComputedStyle(this.element);
    const padX = (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
    const padY = (Number.parseFloat(style.paddingTop) || 0) + (Number.parseFloat(style.paddingBottom) || 0);
    const cell = (
      this.term as unknown as {
        _core?: { _renderService?: { dimensions?: { css?: { cell?: { width: number; height: number } } } } };
      }
    )._core?._renderService?.dimensions?.css?.cell;
    let cols = proposed.cols;
    let rows = proposed.rows;
    if (cell && cell.width > 0 && cell.height > 0) {
      rows = Math.min(rows, Math.floor((this.element.clientHeight - padY) / cell.height));
      cols = Math.min(cols, Math.floor((proposed.cols * cell.width - padX) / cell.width));
    }
    cols = Math.max(2, cols);
    rows = Math.max(1, rows);
    if (cols !== this.term.cols || rows !== this.term.rows) this.term.resize(cols, rows);
  }

  private size(): EngineSize {
    const screen = this.element?.querySelector<HTMLElement>(".xterm-screen");
    return {
      cols: this.term.cols,
      rows: this.term.rows,
      pxWidth: Math.round(screen?.clientWidth ?? 0),
      pxHeight: Math.round(screen?.clientHeight ?? 0),
    };
  }

  focus(): void {
    this.term.focus();
  }

  blur(): void {
    this.term.blur();
  }

  setOptions(options: Partial<EngineOptions>): void {
    this.options = { ...this.options, ...options };
    Object.assign(this.term.options, toXtermOptions(options));
    // A new blink setting waits for the cursor to be steady again when it is held solid right now.
    if (this.blinkSuspended) this.term.options.cursorBlink = false;
    if (options.ligatures !== undefined) this.setLigatures(options.ligatures);
    if (options.images !== undefined) this.setImages(options.images);
    if (options.renderer !== undefined) this.renderers.setWanted(options.renderer === "webgl");
    const geometry =
      options.fontFamily !== undefined || options.fontSize !== undefined || options.lineHeight !== undefined;
    if (geometry) this.fit();
  }

  onData(listener: (bytes: Uint8Array) => void): Disposable {
    const data = this.term.onData((text) => listener(encoder.encode(text)));
    const binary = this.term.onBinary((text) => listener(binaryToBytes(text)));
    return {
      dispose: () => {
        data.dispose();
        binary.dispose();
      },
    };
  }

  onResize(listener: (size: EngineSize) => void): Disposable {
    return this.resize.on(listener);
  }

  onTitle(listener: (title: string) => void): Disposable {
    return this.term.onTitleChange(listener);
  }

  onBell(listener: () => void): Disposable {
    return this.term.onBell(listener);
  }

  onFocusChange(listener: (focused: boolean) => void): Disposable {
    return this.focusChange.on(listener);
  }

  onOsc(code: number, handler: (data: string) => boolean): Disposable {
    return this.term.parser.registerOscHandler(code, handler);
  }

  onSelectionChange(listener: () => void): Disposable {
    return this.term.onSelectionChange(listener);
  }

  hasSelection(): boolean {
    return this.term.hasSelection();
  }

  getSelection(): string {
    return this.term.getSelection();
  }

  getSelectionHtml(): string | undefined {
    const range = this.term.getSelectionPosition();
    if (!range) return undefined;
    const buffer = this.term.buffer.active;
    const cell = buffer.getNullCell();
    // xterm reports the selection with 0-based columns and rows, the end column exclusive.
    return selectionHtml(
      (y) => {
        const line = buffer.getLine(y);
        if (!line) return undefined;
        return { isWrapped: line.isWrapped, cell: (x) => line.getCell(x, cell) };
      },
      { startX: range.start.x, startY: range.start.y, endX: range.end.x, endY: range.end.y },
      this.options.theme,
      this.term.options.fontFamily ?? "monospace",
    );
  }

  clearSelection(): void {
    this.term.clearSelection();
  }

  clearScrollback(): void {
    this.term.clear();
  }

  selectAll(): void {
    this.term.selectAll();
  }

  scrollToBottom(): void {
    this.term.scrollToBottom();
  }

  paste(text: string): void {
    this.term.paste(text);
  }

  findNext(term: string, options: SearchOptions): boolean {
    return this.searchAddon.findNext(term, { ...options, decorations: this.decorations() });
  }

  findPrevious(term: string, options: SearchOptions): boolean {
    return this.searchAddon.findPrevious(term, { ...options, decorations: this.decorations() });
  }

  private decorations() {
    const theme = this.options.theme;
    return {
      matchBackground: theme.selectionBackground.startsWith("#") ? theme.selectionBackground : undefined,
      matchOverviewRuler: theme.brightYellow,
      activeMatchBackground: theme.brightYellow,
      activeMatchColorOverviewRuler: theme.brightYellow,
      matchBorder: theme.yellow,
      activeMatchBorder: theme.foreground,
    };
  }

  clearSearch(): void {
    this.searchAddon.clearDecorations();
    this.term.clearSelection();
  }

  onSearchResults(listener: (results: SearchResults) => void): Disposable {
    return this.searchResults.on(listener);
  }

  setLinkHandlers(handlers: LinkHandlers | null): void {
    this.linkHandlers = handlers;
    this.pathProvider?.dispose();
    this.pathProvider = null;
    if (!handlers) return;
    const provider: ILinkProvider = {
      provideLinks: (y, callback) => {
        const line = this.term.buffer.active.getLine(y - 1);
        if (!line) return callback(undefined);
        const text = line.translateToString(true);
        const links: ILink[] = handlers.findPaths(text).map((match) => ({
          text: match.text,
          range: { start: { x: match.start + 1, y }, end: { x: match.end, y } },
          decorations: { underline: true, pointerCursor: true },
          activate: (event) => handlers.activate({ kind: "path", text: match.text }, event),
          hover: (event) => handlers.hover({ kind: "path", text: match.text }, event),
          leave: () => handlers.leave(),
        }));
        callback(links.length > 0 ? links : undefined);
      },
    };
    this.pathProvider = this.term.registerLinkProvider(provider);
  }

  screenText(): string {
    const buffer = this.term.buffer.active;
    const lines: string[] = [];
    for (let y = 0; y < this.term.rows; y++) {
      lines.push(buffer.getLine(buffer.viewportY + y)?.translateToString(true) ?? "");
    }
    return lines.join("\n");
  }

  registerMarker(offset = 0): EngineMarker | undefined {
    if (this.disposed || this.alternateScreen) return undefined;
    try {
      return this.term.registerMarker(offset);
    } catch {
      return undefined;
    }
  }

  /** A theme colour by name ("red"), or the value itself when it is not a theme colour name. */
  private themeColor(color: string): string {
    const theme = this.options.theme as unknown as Record<string, string>;
    return theme[color] ?? color;
  }

  registerDecoration(spec: DecorationSpec): EngineDecoration | undefined {
    if (this.disposed) return undefined;
    const decoration = this.term.registerDecoration({
      marker: spec.marker as IMarker,
      x: spec.x,
      width: spec.width,
      height: spec.height,
      layer: spec.layer,
      overviewRulerOptions: spec.overviewRuler
        ? {
            color: this.themeColor(spec.overviewRuler.color),
            position: spec.overviewRuler.position,
          }
        : undefined,
    });
    if (!decoration) return undefined;
    return {
      get isDisposed() {
        return decoration.isDisposed;
      },
      onRender: (listener) => decoration.onRender(listener),
      dispose: () => decoration.dispose(),
    };
  }

  line(index: number): { text: string; wrapped: boolean } | null {
    const line = this.term.buffer.active.getLine(index);
    return line ? { text: line.translateToString(true), wrapped: line.isWrapped } : null;
  }

  scrollToLine(line: number): void {
    this.term.scrollToLine(Math.max(0, line));
  }

  selectLines(start: number, end: number): void {
    this.term.selectLines(Math.max(0, start), Math.max(0, end));
  }

  select(from: BufferPoint, length: number): void {
    this.term.select(from.x, from.line, length);
  }

  selectionRange(): { start: BufferPoint; end: BufferPoint } | null {
    const range = this.term.getSelectionPosition();
    if (!range) return null;
    // xterm reports 0-based columns and lines here.
    return { start: { x: range.start.x, line: range.start.y }, end: { x: range.end.x, line: range.end.y } };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.renderers.dispose();
    if (this.blinkTimer) clearTimeout(this.blinkTimer);
    if (this.frame) cancelAnimationFrame(this.frame);
    this.observer?.disconnect();
    this.pathProvider?.dispose();
    for (const subscription of this.subscriptions) subscription.dispose();
    this.resize.clear();
    this.focusChange.clear();
    this.searchResults.clear();
    this.term.dispose();
  }
}

/** Creates the default engine (TRD §4.2 `createTerminal`). */
export function createEngine(options: EngineOptions): TerminalEngine {
  return new XtermEngine(options);
}
