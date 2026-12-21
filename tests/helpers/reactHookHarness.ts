/**
 * Zero-dependency React 19 Hook and React.memo test harness for Node Vitest.
 *
 * Uses the project's existing `react` (`act`, `createElement`, `memo`) and
 * `react-dom/client` (`createRoot`) paired with an isolated minimal DOM shim.
 *
 * Isolation guarantee:
 * - Never imported as a global Vitest setup file.
 * - Callers explicitly invoke `installTestDomGlobals()` / `uninstallTestDomGlobals()`
 *   (usually in `beforeEach` / `afterEach`), restoring exact previous descriptors on
 *   `globalThis` so zero globals leak to other test suites.
 */
import React, { act, createElement, type ReactElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { I18nProvider, type Locale } from '../../src/i18n';

export interface TestEventLike {
  readonly type: string;
  readonly defaultPrevented: boolean;
  returnValue: unknown;
  preventDefault(): void;
}

export function createTestEvent(type: string): TestEventLike {
  let prevented = false;
  return {
    type,
    get defaultPrevented() {
      return prevented;
    },
    returnValue: undefined,
    preventDefault() {
      prevented = true;
    },
  };
}

type EventListenerFn = (event: unknown) => void;

class FakeEventTarget {
  private readonly listeners = new Map<string, Set<EventListenerFn>>();

  addEventListener(type: string, listener: EventListenerFn): void {
    let bucket = this.listeners.get(type);
    if (!bucket) {
      bucket = new Set();
      this.listeners.set(type, bucket);
    }
    bucket.add(listener);
  }

  removeEventListener(type: string, listener: EventListenerFn): void {
    this.listeners.get(type)?.delete(listener);
  }

  dispatchEvent(event: TestEventLike): boolean {
    const bucket = this.listeners.get(event.type);
    if (bucket) {
      for (const listener of Array.from(bucket)) {
        listener(event);
      }
    }
    return !event.defaultPrevented;
  }

  getListenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

class FakeNode extends FakeEventTarget {
  readonly nodeType: number;
  readonly nodeName: string;
  readonly ownerDocument: FakeDocument | null;
  parentNode: FakeNode | null = null;
  childNodes: FakeNode[] = [];
  nodeValue: string | null = null;
  private textValue = '';

  constructor(nodeType: number, nodeName: string, ownerDocument: FakeDocument | null = null) {
    super();
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.ownerDocument = ownerDocument;
  }

  get firstChild(): FakeNode | null {
    return this.childNodes[0] ?? null;
  }

  get lastChild(): FakeNode | null {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }

  get nextSibling(): FakeNode | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null;
  }

  appendChild(child: FakeNode): FakeNode {
    if (child.parentNode) {
      child.parentNode.removeChild(child);
    }
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }

  insertBefore(child: FakeNode, ref: FakeNode | null): FakeNode {
    if (!ref) return this.appendChild(child);
    if (child.parentNode) {
      child.parentNode.removeChild(child);
    }
    const idx = this.childNodes.indexOf(ref);
    child.parentNode = this;
    if (idx < 0) {
      this.childNodes.push(child);
    } else {
      this.childNodes.splice(idx, 0, child);
    }
    return child;
  }

  removeChild(child: FakeNode): FakeNode {
    const idx = this.childNodes.indexOf(child);
    if (idx >= 0) {
      this.childNodes.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  get textContent(): string {
    return this.textValue;
  }

  set textContent(value: string) {
    this.childNodes = [];
    this.textValue = String(value);
  }
}

class FakeElement extends FakeNode {
  readonly tagName: string;
  readonly namespaceURI = 'http://www.w3.org/1999/xhtml';
  readonly style: Record<string, unknown> = {
    setProperty(prop: string, value: string): void {
      (this as Record<string, unknown>)[prop] = value;
    },
    removeProperty(prop: string): string {
      const prev = String((this as Record<string, unknown>)[prop] ?? '');
      delete (this as Record<string, unknown>)[prop];
      return prev;
    },
    getPropertyValue(prop: string): string {
      return String((this as Record<string, unknown>)[prop] ?? '');
    },
  };
  readonly dataset: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  lang = 'en';
  private readonly classes = new Set<string>();

  readonly classList = {
    add: (...names: string[]): void => {
      for (const name of names) this.classes.add(name);
    },
    remove: (...names: string[]): void => {
      for (const name of names) this.classes.delete(name);
    },
    toggle: (name: string, force?: boolean): boolean => {
      const next = force === undefined ? !this.classes.has(name) : Boolean(force);
      if (next) {
        this.classes.add(name);
      } else {
        this.classes.delete(name);
      }
      return next;
    },
    contains: (name: string): boolean => this.classes.has(name),
  };

  constructor(tag: string, ownerDocument: FakeDocument) {
    super(1, tag.toUpperCase(), ownerDocument);
    this.tagName = tag.toUpperCase();
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, String(value));
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  getAttributeNames(): string[] {
    return Array.from(this.attributes.keys());
  }

  contains(target: FakeNode | null): boolean {
    let cursor = target;
    while (cursor) {
      if (cursor === this) return true;
      cursor = cursor.parentNode;
    }
    return false;
  }

  getBoundingClientRect(): {
    x: number;
    y: number;
    left: number;
    top: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
  } {
    return { x: 0, y: 0, left: 0, top: 0, right: 100, bottom: 32, width: 100, height: 32 };
  }

  private matchesSimpleSelector(selector: string): boolean {
    const trimmed = selector.trim();
    const attrMatch = /^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]$/.exec(trimmed);
    if (attrMatch) {
      const attrName = attrMatch[1]!;
      const expectedValue = attrMatch[2];
      if (expectedValue === undefined) {
        return this.attributes.has(attrName);
      }
      return this.attributes.get(attrName) === expectedValue;
    }
    if (/^[a-zA-Z][a-zA-Z0-9-]*$/.test(trimmed)) {
      return this.tagName === trimmed.toUpperCase();
    }
    return false;
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  querySelectorAll(selector: string): FakeElement[] {
    const out: FakeElement[] = [];
    const walk = (node: FakeNode): void => {
      for (const child of node.childNodes) {
        if (child instanceof FakeElement) {
          if (child.matchesSimpleSelector(selector)) {
            out.push(child);
          }
          walk(child);
        }
      }
    };
    walk(this);
    return out;
  }

  value = '';
  selected = false;
  defaultSelected = false;

  get options(): FakeElement[] {
    const out: FakeElement[] = [];
    const walk = (node: FakeNode): void => {
      for (const child of node.childNodes) {
        if (child instanceof FakeElement) {
          if (child.tagName === 'OPTION') {
            out.push(child);
          } else {
            walk(child);
          }
        }
      }
    };
    walk(this);
    return out;
  }

  focus(): void {
    if (this.ownerDocument) {
      this.ownerDocument.activeElement = this;
    }
  }
}

class FakeHTMLIFrameElement extends FakeElement {}

class FakeDocument extends FakeNode {
  readonly defaultView: FakeWindow;
  readonly documentElement: FakeElement;
  readonly head: FakeElement;
  readonly body: FakeElement;
  activeElement: FakeElement;

  constructor(defaultView: FakeWindow) {
    super(9, '#document', null);
    this.defaultView = defaultView;
    this.documentElement = new FakeElement('html', this);
    this.head = new FakeElement('head', this);
    this.body = new FakeElement('body', this);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
    this.activeElement = this.body;
  }

  createElement(tag: string): FakeElement {
    return new FakeElement(tag, this);
  }

  createElementNS(_namespaceURI: string, tag: string): FakeElement {
    return new FakeElement(tag, this);
  }

  createTextNode(text: string): FakeNode {
    const node = new FakeNode(3, '#text', this);
    node.nodeValue = String(text);
    return node;
  }

  createComment(text: string): FakeNode {
    const node = new FakeNode(8, '#comment', this);
    node.nodeValue = String(text);
    return node;
  }

  querySelector(_selector: string): FakeElement | null {
    return null;
  }
}

class FakeMemoryStorage {
  private readonly store = new Map<string, string>();

  get length(): number {
    return this.store.size;
  }

  getItem(key: string): string | null {
    return this.store.has(key) ? (this.store.get(key) ?? null) : null;
  }

  setItem(key: string, value: string): void {
    this.store.set(key, String(value));
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }

  key(index: number): string | null {
    return Array.from(this.store.keys())[index] ?? null;
  }
}

export class FakeWindow extends FakeEventTarget {
  readonly document: FakeDocument;
  readonly window: FakeWindow;
  readonly HTMLElement = FakeElement;
  readonly HTMLIFrameElement = FakeHTMLIFrameElement;
  readonly Element = FakeElement;
  readonly Node = FakeNode;
  readonly localStorage = new FakeMemoryStorage();
  innerWidth = 1440;
  innerHeight = 900;

  constructor() {
    super();
    this.window = this;
    this.document = new FakeDocument(this);
  }

  setTimeout(handler: (...args: unknown[]) => void, timeout?: number, ...args: unknown[]): ReturnType<typeof setTimeout> {
    return globalThis.setTimeout(handler, timeout, ...args);
  }

  clearTimeout(id?: ReturnType<typeof setTimeout>): void {
    globalThis.clearTimeout(id);
  }

  setInterval(handler: (...args: unknown[]) => void, timeout?: number, ...args: unknown[]): ReturnType<typeof setInterval> {
    return globalThis.setInterval(handler, timeout, ...args);
  }

  clearInterval(id?: ReturnType<typeof setInterval>): void {
    globalThis.clearInterval(id);
  }

  getComputedStyle(_el: unknown): Record<string, unknown> {
    return {
      paddingLeft: '8px',
      paddingRight: '8px',
      paddingTop: '4px',
      paddingBottom: '4px',
      fontSize: '13px',
      fontWeight: '500',
      lineHeight: '18px',
      letterSpacing: '0px',
      getPropertyValue: () => '',
    };
  }

  requestAnimationFrame(cb: (time: number) => void): number {
    return globalThis.setTimeout(() => cb(Date.now()), 0) as unknown as number;
  }

  cancelAnimationFrame(id: number): void {
    globalThis.clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
  }

  matchMedia(_query: string): {
    readonly matches: boolean;
    readonly addEventListener: () => void;
    readonly removeEventListener: () => void;
  } {
    return {
      matches: true,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
  }
}

const PATCHED_GLOBAL_KEYS = [
  'IS_REACT_ACT_ENVIRONMENT',
  'window',
  'document',
  'HTMLElement',
  'HTMLIFrameElement',
  'Element',
  'Node',
] as const;

type PatchedGlobalKey = (typeof PATCHED_GLOBAL_KEYS)[number];

export interface InstalledTestDom {
  readonly window: FakeWindow;
  readonly document: FakeDocument;
  readonly uninstall: () => void;
}

let activeUninstall: (() => void) | null = null;

/**
 * Install an isolated minimal DOM shim onto `globalThis` for React 19 `createRoot` + `act`.
 * Always pair with `uninstallTestDomGlobals()` in `afterEach`.
 */
export function installTestDomGlobals(): InstalledTestDom {
  if (activeUninstall) {
    activeUninstall();
    activeUninstall = null;
  }

  const globalRecord = globalThis as Record<string, unknown>;
  const savedDescriptors = new Map<PatchedGlobalKey, PropertyDescriptor | undefined>();
  for (const key of PATCHED_GLOBAL_KEYS) {
    savedDescriptors.set(key, Object.getOwnPropertyDescriptor(globalRecord, key));
  }

  const win = new FakeWindow();
  const values: Record<PatchedGlobalKey, unknown> = {
    IS_REACT_ACT_ENVIRONMENT: true,
    window: win,
    document: win.document,
    HTMLElement: FakeElement,
    HTMLIFrameElement: FakeHTMLIFrameElement,
    Element: FakeElement,
    Node: FakeNode,
  };

  for (const key of PATCHED_GLOBAL_KEYS) {
    Object.defineProperty(globalRecord, key, {
      value: values[key],
      configurable: true,
      writable: true,
      enumerable: true,
    });
  }

  let uninstalled = false;
  const uninstall = (): void => {
    if (uninstalled) return;
    uninstalled = true;
    for (const key of PATCHED_GLOBAL_KEYS) {
      const prev = savedDescriptors.get(key);
      if (prev) {
        Object.defineProperty(globalRecord, key, prev);
      } else {
        delete globalRecord[key];
      }
    }
    if (activeUninstall === uninstall) {
      activeUninstall = null;
    }
  };

  activeUninstall = uninstall;
  return {
    window: win,
    document: win.document,
    uninstall,
  };
}

export function uninstallTestDomGlobals(): void {
  if (activeUninstall) {
    activeUninstall();
    activeUninstall = null;
  }
}

export interface MountedHookHandle<TResult, TProps> {
  readonly result: { current: TResult };
  readonly rerender: (nextProps: TProps) => Promise<void>;
  readonly unmount: () => Promise<void>;
  readonly getRenderCount: () => number;
}

/**
 * Mount a real React 19 Hook inside `I18nProvider` using `react-dom/client` `createRoot` + `act`.
 */
export async function renderHook<TResult, TProps = undefined>(
  useHook: (props: TProps) => TResult,
  options?: {
    readonly initialProps?: TProps;
    readonly locale?: Locale;
    readonly strictMode?: boolean;
  },
): Promise<MountedHookHandle<TResult, TProps>> {
  const doc = (globalThis as unknown as { document?: FakeDocument }).document;
  if (!doc) {
    throw new Error('renderHook requires installTestDomGlobals() to be called first.');
  }

  const container = doc.createElement('div');
  doc.body.appendChild(container);
  const root: Root = createRoot(container as unknown as Element);

  const result = { current: undefined as unknown as TResult };
  let renderCount = 0;
  let currentProps = options?.initialProps as TProps;
  const locale: Locale = options?.locale ?? 'en';
  const strictMode = options?.strictMode ?? false;

  function HookProbe({ hookProps }: { readonly hookProps: TProps }): ReactNode {
    renderCount += 1;
    result.current = useHook(hookProps);
    return null;
  }

  const buildTree = (hookProps: TProps): ReactElement => {
    const providerTree = createElement(
      I18nProvider,
      { initialLocale: locale, children: createElement(HookProbe, { hookProps }) },
    );
    return strictMode
      ? createElement(React.StrictMode, null, providerTree)
      : providerTree;
  };

  await act(async () => {
    root.render(buildTree(currentProps));
  });

  const rerender = async (nextProps: TProps): Promise<void> => {
    currentProps = nextProps;
    await act(async () => {
      root.render(buildTree(currentProps));
    });
  };

  const unmount = async (): Promise<void> => {
    await act(async () => {
      root.unmount();
    });
    if (container.parentNode) {
      container.parentNode.removeChild(container);
    }
  };

  return {
    result,
    rerender,
    unmount,
    getRenderCount: () => renderCount,
  };
}

export interface MountedTreeHandle {
  readonly container: FakeElement;
  readonly rerender: (element: ReactElement) => Promise<void>;
  readonly unmount: () => Promise<void>;
}

/**
 * Mount an arbitrary React 19 component tree (wrapped in `I18nProvider`) using `createRoot` + `act`.
 */
export async function renderReactTree(
  element: ReactElement,
  locale: Locale = 'en',
  options?: { readonly strictMode?: boolean },
): Promise<MountedTreeHandle> {
  const doc = (globalThis as unknown as { document?: FakeDocument }).document;
  if (!doc) {
    throw new Error('renderReactTree requires installTestDomGlobals() to be called first.');
  }

  const container = doc.createElement('div');
  doc.body.appendChild(container);
  const root: Root = createRoot(container as unknown as Element);
  const strictMode = options?.strictMode ?? false;

  const wrap = (child: ReactElement): ReactElement => {
    const providerTree = createElement(I18nProvider, {
      initialLocale: locale,
      children: child,
    });
    return strictMode
      ? createElement(React.StrictMode, null, providerTree)
      : providerTree;
  };

  await act(async () => {
    root.render(wrap(element));
  });

  return {
    container,
    async rerender(nextElement: ReactElement): Promise<void> {
      await act(async () => {
        root.render(wrap(nextElement));
      });
    },
    async unmount(): Promise<void> {
      await act(async () => {
        root.unmount();
      });
      if (container.parentNode) {
        container.parentNode.removeChild(container);
      }
    },
  };
}

export { act, React };
