// A sitemap for a made-up shop, to try the checks with and for their tests. It has a few of the mistakes
// that are often made; the address, the names and the products don't exist.

export const SAMPLE_SITEMAP = `// Acme shop
Evergage.init({
  cookieDomain: "www.acme.example"
}).then(() => {
  const config = {
    global: {
      contentZones: [
        { name: "global_popup" },
        { name: "global_infobar_top_of_page", selector: "header.site-nav" }
      ],
      listeners: [
        Evergage.listener("submit", ".newsletter-form", () => {
          const email = Evergage.cashDom(".newsletter-form input[name='email']").val();
          if (email) {
            Evergage.sendEvent({ action: "Newsletter Signup", user: { attributes: { emailAddress: email } } });
          }
        })
      ],
      onActionEvent: (actionEvent) => {
        const customer = window.digitalData.user.id;
        if (customer) {
          actionEvent.user = actionEvent.user || {};
          actionEvent.user.identities = { customerId: customer };
        }
        return actionEvent;
      }
    },
    pageTypeDefault: { name: "default" },
    pageTypes: [
      {
        name: "home",
        action: "Homepage",
        isMatch: () => /^\\/$/.test(window.location.pathname),
        contentZones: [
          { name: "home_hero", selector: ".css-1x8f3ab" },
          { name: "home_recs", selector: "#recommendations" }
        ]
      },
      {
        name: "category",
        action: "View Category",
        isMatch: () => window.location.pathname.includes("/shop/"),
        catalog: {
          Category: { _id: () => Evergage.util.buildCategoryId(".breadcrumb li a", null, null, (id) => id.toUpperCase()) }
        }
      },
      {
        name: "product",
        action: "View Item",
        isMatch: () => window.location.pathname.includes("/shop/product/"),
        catalog: {
          Product: {
            _id: () => Evergage.cashDom("[data-product-id]").attr("data-product-id"),
            name: Evergage.resolvers.fromSelector("h1.product-name"),
            url: Evergage.resolvers.fromHref(),
            imageUrl: Evergage.resolvers.fromSelectorAttribute(".product-image img", "src"),
            price: () => Number(document.querySelector(".product-price").textContent.replace(/[^0-9.]/g, "")),
            inventoryCount: 1,
            categories: () => Evergage.util.buildCategoryId(".breadcrumb li a", null, true, (id) => [id.toUpperCase()]),
            dimensions: {
              Brand: () => [Evergage.cashDom(".product-brand").text()]
            }
          }
        },
        contentZones: [
          { name: "product_recs", selector: "#product-recommendations" }
        ],
        listeners: [
          Evergage.listener("click", ".add-to-cart", () => {
            const lineItem = Evergage.util.buildLineItemFromPageState("select[name='quantity']");
            Evergage.sendEvent({ itemAction: Evergage.ItemAction.AddToCart, cart: { singleLine: { Product: lineItem } } });
          })
        ]
      },
      {
        name: "cart",
        isMatch: () => $(".cart-page").length > 0,
        itemAction: Evergage.ItemAction.ViewCart
      },
      {
        name: "order_confirmation",
        action: "Order Confirmation",
        isMatch: () => /\\/order\\/thank-you/.test(window.location.pathname),
        itemAction: Evergage.ItemAction.Purchase,
        order: {
          Product: {
            orderId: () => Evergage.cashDom(".order-number").text().trim(),
            lineItems: {
              _id: () => Evergage.cashDom(".order-line").map((i, el) => el.getAttribute("data-product-id")).get(),
              price: () => Evergage.cashDom(".order-line .price").map((i, el) => el.textContent).get(),
              quantity: () => Evergage.cashDom(".order-line .quantity").map((i, el) => el.textContent).get()
            }
          }
        }
      }
    ]
  };
  Evergage.initSitemap(config);
});
`;
