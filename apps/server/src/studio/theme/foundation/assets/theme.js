/* Cart, options and menu. Loaded once, no dependencies. Every form still works without it. */
(() => {
  const root = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || "/";
  const define = (name, type) => customElements.get(name) || customElements.define(name, type);
  const parse = (html) => new DOMParser().parseFromString(html, "text/html");
  const drawer = () => document.querySelector("cart-drawer");
  const sectionsToRender = () =>
    [...document.querySelectorAll("[data-section]")].map((el) => el.dataset.section);

  const post = async (path, body) => {
    const response = await fetch(root + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ ...body, sections: sectionsToRender() }),
    });
    const answer = await response.json();
    if (!response.ok || answer.status >= 400)
      throw new Error(answer.description || answer.message || "");
    return answer;
  };

  const refresh = (sections) => {
    for (const [id, html] of Object.entries(sections || {})) {
      const now = document.querySelector(`[data-section="${CSS.escape(id)}"]`);
      const next = html && parse(html).querySelector("[data-section]");
      if (!now || !next) continue;
      if (now.localName === "cart-drawer") {
        const panel = now.querySelector("dialog");
        panel.replaceChildren(...next.querySelector("dialog").childNodes);
      } else now.replaceChildren(...next.childNodes);
    }
    const lines = [...document.querySelectorAll("cart-drawer .stepper span")];
    const count = lines.reduce((sum, el) => sum + Number(el.textContent), 0);
    for (const badge of document.querySelectorAll("[data-cart-count]")) {
      badge.textContent = count;
      badge.hidden = count === 0;
    }
    document.dispatchEvent(new CustomEvent("cart:change", { detail: { count } }));
  };

  /* Changing a quantity works the same in the drawer and on the cart page. */
  document.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-qty]");
    if (button) {
      const line = button.closest("[data-line]");
      const area = button.closest("[data-cart-body]");
      area.toggleAttribute("data-busy", true);
      try {
        refresh(
          (
            await post("cart/change.js", {
              line: Number(line.dataset.line),
              quantity: Number(button.dataset.qty),
            })
          ).sections,
        );
      } catch (error) {
        const note = document.querySelector(".drawer__error");
        if (note) {
          note.hidden = false;
          note.textContent = error.message;
        }
      }
      area.removeAttribute("data-busy");
      return;
    }
    if (event.target.closest("[data-open-cart]") && drawer() && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      drawer().open();
    }
  });
  document.addEventListener("change", (event) => {
    if (event.target.matches("[data-submit]")) event.target.form.submit();
  });

  define(
    "cart-drawer",
    class extends HTMLElement {
      connectedCallback() {
        this.panel = this.querySelector("dialog");
        this.panel.addEventListener("click", (event) => {
          if (event.target === this.panel || event.target.closest("[data-close]"))
            this.panel.close();
        });
      }
      open() {
        if (!this.panel.open) this.panel.showModal();
      }
    },
  );

  define(
    "site-header",
    class extends HTMLElement {
      connectedCallback() {
        this.button = this.querySelector(".header__menu");
        this.button.addEventListener("click", () => this.show(!this.hasAttribute("data-open")));
        this.addEventListener("keydown", (event) => {
          if (event.key === "Escape" && this.hasAttribute("data-open")) {
            this.show(false);
            this.button.focus();
          }
        });
        this.away = (event) => {
          if (!this.contains(event.target)) this.show(false);
        };
        document.addEventListener("click", this.away);
      }
      disconnectedCallback() {
        document.removeEventListener("click", this.away);
      }
      show(open) {
        this.toggleAttribute("data-open", open);
        this.button.setAttribute("aria-expanded", String(open));
      }
    },
  );

  define(
    "product-form",
    class extends HTMLElement {
      connectedCallback() {
        this.form = this.querySelector("form");
        this.button = this.querySelector("[data-add]");
        this.label = this.querySelector("[data-label]");
        this.available = !this.button.disabled;
        this.variants = JSON.parse(this.querySelector("[data-variants]").textContent);
        this.addEventListener("change", (event) => {
          if (event.target.dataset.option) this.choose();
        });
        this.form.addEventListener("submit", (event) => this.add(event));
        this.mark();
      }
      picked() {
        return [...this.querySelectorAll("[data-option]:checked")].map((el) => el.value);
      }
      mark() {
        const picked = this.picked();
        for (const input of this.querySelectorAll("[data-option]")) {
          const at = Number(input.dataset.option) - 1;
          const open = this.variants.some(
            (v) =>
              v.available &&
              v.options.every((o, i) => (i === at ? o === input.value : o === picked[i])),
          );
          document
            .querySelector(`label[for="${CSS.escape(input.id)}"]`)
            ?.toggleAttribute("data-out", !open);
        }
      }
      choose() {
        const picked = this.picked();
        const variant = this.variants.find((v) => v.options.every((o, i) => o === picked[i]));
        this.mark();
        this.available = !!variant?.available;
        this.button.disabled = !this.available || this.button.hasAttribute("aria-busy");
        this.label.textContent = !variant
          ? this.dataset.unavailable
          : variant.available
            ? this.dataset.addLabel
            : this.dataset.soldOut;
        this.form.elements.id.value = variant?.id ?? "";
        this.querySelector("[data-price]").hidden = !variant;
        if (!variant) return;
        const price = this.querySelector("[data-price] .price");
        price.replaceChildren(
          Object.assign(document.createElement("span"), { textContent: variant.price }),
        );
        if (variant.was)
          price.append(Object.assign(document.createElement("s"), { textContent: variant.was }));
        if (document.body.classList.contains("template-product")) {
          const url = new URL(location.href);
          url.searchParams.set("variant", variant.id);
          history.replaceState({}, "", url);
        }
        this.dispatchEvent(new CustomEvent("variant:change", { bubbles: true, detail: variant }));
      }
      async add(event) {
        if (!drawer()) return;
        event.preventDefault();
        if (this.button.disabled) return;
        const note = this.querySelector(".buy__error");
        note.hidden = true;
        this.button.setAttribute("aria-busy", "true");
        this.button.disabled = true;
        try {
          refresh(
            (
              await post("cart/add.js", {
                items: [{ id: Number(this.form.elements.id.value), quantity: 1 }],
              })
            ).sections,
          );
          drawer().open();
        } catch (error) {
          note.textContent = error.message;
          note.hidden = !error.message;
        }
        this.button.removeAttribute("aria-busy");
        this.button.disabled = !this.available;
      }
    },
  );

  define(
    "product-gallery",
    class extends HTMLElement {
      connectedCallback() {
        const items = [...this.querySelectorAll("[data-media]")];
        const thumbs = this.querySelector(".gallery__thumbs");
        if (!thumbs || !items.length) return;
        const desktop = matchMedia("(min-width: 900px)");
        const buttons = [...thumbs.querySelectorAll("button")];
        let current = items[0];
        const select = (item) => {
          if (!item) return;
          if (item !== current) current.querySelector("video")?.pause();
          current = item;
          thumbs.hidden = !desktop.matches;
          for (const slide of items) slide.hidden = desktop.matches && slide !== current;
          for (const button of buttons)
            button.setAttribute("aria-pressed", String(button.dataset.show === item.dataset.media));
          if (!desktop.matches) this.scrollTo({ left: item.offsetLeft - items[0].offsetLeft });
        };
        this.on = (event) =>
          select(items.find((item) => item.dataset.media === String(event.detail.media)));
        this.pick = (event) => {
          const button = event.target.closest("[data-show]");
          if (button) select(items.find((item) => item.dataset.media === button.dataset.show));
        };
        this.resize = () => select(current);
        this.breakpoint = desktop;
        this.resize();
        this.addEventListener("click", this.pick);
        desktop.addEventListener("change", this.resize);
        document.addEventListener("variant:change", this.on);
      }
      disconnectedCallback() {
        this.breakpoint?.removeEventListener("change", this.resize);
        this.removeEventListener("click", this.pick);
        document.removeEventListener("variant:change", this.on);
      }
    },
  );
  /* On a phone the button follows the customer down the page once the real one is out of sight. */
  define(
    "buy-bar",
    class extends HTMLElement {
      connectedCallback() {
        const real = document.querySelector("product-form [data-add]");
        if (!real) return;
        /* Reaching far below the screen, this only changes when the button leaves over the top. */
        this.watch = new IntersectionObserver(
          (all) => {
            this.hidden = all.at(-1).isIntersecting || real.disabled;
          },
          { rootMargin: "0px 0px 100000px 0px" },
        );
        this.watch.observe(real);
        this.querySelector("button").addEventListener("click", () => real.click());
      }
      disconnectedCallback() {
        this.watch?.disconnect();
      }
    },
  );
  define("cart-lines", class extends HTMLElement {});
})();
