import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'http://localhost:3000/subjects',
  pretendToBeVisual: true,
});

function assignGlobal(key: string, value: unknown): void {
  const existing = Object.getOwnPropertyDescriptor(globalThis, key);
  if (!existing || existing.configurable) {
    Object.defineProperty(globalThis, key, {
      value,
      configurable: true,
      writable: true,
    });
  }
}

assignGlobal('window', dom.window);
assignGlobal('document', dom.window.document);
assignGlobal('navigator', dom.window.navigator);
assignGlobal('HTMLElement', dom.window.HTMLElement);
assignGlobal('HTMLButtonElement', dom.window.HTMLButtonElement);
assignGlobal('HTMLInputElement', dom.window.HTMLInputElement);
assignGlobal('HTMLSelectElement', dom.window.HTMLSelectElement);
assignGlobal('HTMLTextAreaElement', dom.window.HTMLTextAreaElement);
assignGlobal('Element', dom.window.Element);
assignGlobal('SVGElement', dom.window.SVGElement);
assignGlobal('Node', dom.window.Node);
assignGlobal('Event', dom.window.Event);
assignGlobal('KeyboardEvent', dom.window.KeyboardEvent);
assignGlobal('MouseEvent', dom.window.MouseEvent);
assignGlobal('CustomEvent', dom.window.CustomEvent);
assignGlobal('PopStateEvent', dom.window.PopStateEvent);
assignGlobal('BeforeUnloadEvent', dom.window.BeforeUnloadEvent);
assignGlobal('MutationObserver', dom.window.MutationObserver);
assignGlobal('getComputedStyle', dom.window.getComputedStyle.bind(dom.window));
assignGlobal('requestAnimationFrame', (cb: FrameRequestCallback) =>
  globalThis.setTimeout(() => cb(Date.now()), 0),
);
assignGlobal('cancelAnimationFrame', (id: number) => globalThis.clearTimeout(id));

if (!dom.window.matchMedia) {
  dom.window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
}
assignGlobal('matchMedia', dom.window.matchMedia.bind(dom.window));

if (!('onLine' in dom.window.navigator)) {
  Object.defineProperty(dom.window.navigator, 'onLine', {
    value: true,
    configurable: true,
    writable: true,
  });
}

export function resetDomLocation(pathWithQuery = '/subjects'): void {
  dom.window.history.replaceState(null, '', pathWithQuery);
  dom.window.document.body.innerHTML = '<div id="root"></div>';
  dom.window.document.body.style.overflow = '';
}
