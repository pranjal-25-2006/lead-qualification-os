// The chat bubble for any website: <script src="https://your-foyer-address/widget.js" async></script>
(() => {
  const base = new URL('.', document.currentScript.src).href;
  const start = () => {
    const host = document.body.appendChild(document.createElement('div')), root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>
      :host { all: initial; position: fixed; right: 20px; bottom: 20px; z-index: 2147483000; }
      button { display: grid; place-items: center; width: 60px; height: 60px; margin-left: auto; padding: 0; border: 0; border-radius: 30px 30px 12px 12px; background: #0c2e35; color: #ffc98a; cursor: pointer; box-shadow: 0 8px 28px #0005; }
      button:hover { background: #164650; } button:focus-visible { outline: 3px solid #ffc98a; outline-offset: 2px; }
      iframe { display: block; width: min(390px, calc(100vw - 32px)); height: min(620px, calc(100dvh - 116px)); margin-bottom: 14px; border: 0; border-radius: 18px; background: #f2f6f6; box-shadow: 0 16px 60px #0005; } [hidden] { display: none; }
      @media (max-width: 480px) { :host { right: 16px; bottom: 16px; } }
    </style><button type="button" aria-expanded="false" aria-label="Chat with us"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/></svg></button>`;
    const button = root.querySelector('button'); let frame;
    const toggle = open => { frame.hidden = !open; button.setAttribute('aria-expanded', open); button.setAttribute('aria-label', open ? 'Close chat' : 'Chat with us'); };
    button.addEventListener('click', () => {
      if (!frame) { frame = Object.assign(document.createElement('iframe'), { src: base + 'chat.html', title: 'Chat', hidden: true }); button.before(frame); } // loaded only when someone wants it
      toggle(frame.hidden);
    });
    root.addEventListener('keydown', e => { if (e.key === 'Escape' && frame) { toggle(false); button.focus(); } });
  };
  if (document.body) start(); else addEventListener('DOMContentLoaded', start);
})();
