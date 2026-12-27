import "~/index.css";
import { RegistryProvider } from "@effect/atom-react";
import {
  EnvironmentId,
  type StudioCommand,
  type StudioCommandResult,
  type StudioPageReview,
  type StudioShop,
  type StudioShopProduct,
  type StudioSiteSummary,
} from "@t3tools/contracts";
import { productPage } from "@t3tools/shared/studio/storefront";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { serverEnvironment } from "../../state/server";
import type { useNewProject } from "../studio/newProject";
import { Dialog, DialogPopup } from "../ui/dialog";
import { SendPage } from "./SendPage";
import { StoreConnect } from "./StoreConnect";
import { SourceProduct } from "./SourceProduct";
import { StoreProduct } from "./StoreProduct";

const environmentId = EnvironmentId.make("local");
const at = "2026-12-22T00:00:00.000Z";
const shop: StudioShop = {
  id: "shop",
  clientId: "atlas",
  domain: "atlas.myshopify.com",
  name: "Atlas Goods",
  url: "https://atlas.example",
  currency: "USD",
  scopes: ["read_products", "write_online_store_pages"],
  credential: "app",
  status: "connected",
  statusDetail: null,
  checkedAt: at,
};
const picture = (color: string) =>
  "data:image/svg+xml," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600"><rect width="600" height="600" fill="${color}"/><circle cx="300" cy="260" r="130" fill="#fff6"/></svg>`,
  );
const product: StudioShopProduct = {
  id: "gid://shopify/Product/1",
  title: "Ridge lamp",
  handle: "ridge-lamp",
  url: "https://atlas.example/products/ridge-lamp",
  status: "ACTIVE",
  vendor: "Atlas",
  currency: "USD",
  description: "A warm lamp for late reading. Its brass arm folds flat for a small desk.",
  points: ["Dims to 1%", "Folds flat"],
  images: ["#b45c3a", "#3c5a50", "#c9a15a"].map((color, index) => ({
    url: picture(color),
    alt: `Lamp ${index + 1}`,
  })),
  variants: [
    { id: "brass", title: "Brass", price: "48.00", compareAtPrice: null, available: true },
    { id: "steel", title: "Steel", price: "44.00", compareAtPrice: null, available: true },
  ],
  unitCosts: [{ variantId: "brass", amount: "12.00" }],
  readAt: at,
};
const summary: StudioSiteSummary = {
  id: "site",
  clientId: "atlas",
  shopId: "shop",
  name: "Atlas",
  pages: 2,
  image: null,
  accent: "#B4432E",
  updatedAt: at,
};
const lamp = productPage(product, [], "lamp");
const said = {
  message: "",
  campaignId: null,
  revision: null,
  id: null,
  url: null,
  handled: true,
  preview: null,
};
type Projects = ReturnType<typeof useNewProject>;
const setup = () => {
  const run = vi.fn((_: StudioCommand) =>
    Promise.resolve<StudioCommandResult | null>({ ...said, id: "made" }),
  );
  return { run, projects: { environmentId, error: null, run } as unknown as Projects };
};

const registration = serverEnvironment.studioLook({
  environmentId,
  input: { type: "shop.signInStatus" },
});
it("checks the store first and sends only its permanent domain and chosen credentials", async () => {
  const { run, projects } = setup();
  const connected = vi.fn();
  await using screen = await render(
    <RegistryProvider
      initialValues={[[registration, AsyncResult.success({ ...said, canSignIn: false })]]}
    >
      <StoreConnect projects={projects} connected={connected} clientId="atlas" />
    </RegistryProvider>,
  );
  const address = screen.getByRole("textbox", { name: "Store address" });
  await address.fill("atlas.example");
  const next = screen.getByRole("button", { name: "Continue", exact: true });
  await next.click();
  await expect.element(screen.getByRole("alert")).toBeVisible();
  expect(run).not.toHaveBeenCalled();
  await address.fill("https://admin.shopify.com/store/atlas/products?extra=removed");
  await next.click();
  await page.getByText("Set up an app or change permissions").click();
  await expect.element(page.getByRole("button", { name: "Copy scopes" })).toBeVisible();
  await page.getByRole("textbox", { name: "Client ID" }).fill("app");
  await page.getByLabelText("Client secret").fill("hidden");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  expect(run).toHaveBeenCalledExactlyOnceWith({
    type: "shop.connect",
    clientId: "atlas",
    domain: "atlas.myshopify.com",
    credential: { type: "app", appId: "app", appSecret: "hidden" },
  });
  expect(connected).toHaveBeenCalledExactlyOnceWith("made");
});

it("offers browser sign-in first and only requests optional access when selected", async () => {
  const { run, projects } = setup();
  await using screen = await render(
    <RegistryProvider
      initialValues={[[registration, AsyncResult.success({ ...said, canSignIn: true })]]}
    >
      <StoreConnect projects={projects} clientId="atlas" />
    </RegistryProvider>,
  );
  await screen.getByRole("textbox", { name: "Store address" }).fill(shop.domain);
  await screen.getByRole("button", { name: "Continue", exact: true }).click();
  await expect.element(page.getByLabelText("Client secret")).not.toBeInTheDocument();
  // Building a store needs products on sale, so that choice comes with it.
  const drafts = page.getByRole("checkbox", { name: /Create product drafts/u });
  await expect.element(drafts).toBeDisabled();
  await page.getByRole("checkbox", { name: /Build your store/u }).click();
  await drafts.click();
  await page.getByRole("button", { name: "Continue with Shopify" }).click();
  expect(run).toHaveBeenCalledExactlyOnceWith({
    type: "shop.authorize",
    domain: shop.domain,
    clientId: "atlas",
    productDrafts: false,
    sales: true,
    files: true,
    build: false,
  });
});

it("shows what a sale leaves and adds the product to a site", async () => {
  const { run, projects } = setup();
  const look = serverEnvironment.studioLook({
    environmentId,
    input: { type: "shop.product", shopId: "shop", productId: product.id },
  });
  await using _screen = await render(
    <RegistryProvider
      initialValues={[[look, AsyncResult.success({ ...said, shopProduct: product })]]}
    >
      <Dialog open>
        <DialogPopup>
          <StoreProduct
            projects={projects}
            clientId="atlas"
            shop={shop}
            sites={[summary]}
            productId={product.id}
          />
        </DialogPopup>
      </Dialog>
    </RegistryProvider>,
  );
  await page.getByText(/What one sale leaves/u).click();
  await page.getByRole("spinbutton", { name: "Shipping you pay" }).fill("6");
  await expect.element(page.getByText(/\$30\.00 of \$48\.00 \(63%\)/u)).toBeVisible();
  await page.getByRole("button", { name: "Build a page" }).click();
  await page.getByRole("menuitem", { name: "Add to Atlas" }).click();
  expect(run).toHaveBeenCalledExactlyOnceWith({
    type: "site.product",
    siteId: "site",
    productId: product.id,
  });
});

it("changes a live page only after it is confirmed", async () => {
  const { run } = setup();
  const pageReview: StudioPageReview = {
    id: "review",
    action: "update",
    shopName: "Atlas Goods",
    title: "Ridge lamp",
    handle: "ridge-lamp",
    live: true,
    bytes: 100,
    html: "<p>Sent</p>",
    notes: ["edited_in_shopify"],
    expiresAt: at,
  };
  run.mockResolvedValue({ ...said, pageReview });
  await using screen = await render(<SendPage siteId="site" page={lamp} run={run} error={null} />);
  await screen.getByRole("button", { name: "Send page" }).click();
  const send = page.getByRole("button", { name: "Update live page" });
  await expect.element(send).toBeDisabled();
  await page.getByRole("checkbox", { name: "Change the page customers see now" }).click();
  await send.click();
  expect(run).toHaveBeenLastCalledWith({
    type: "page.send",
    reviewId: "review",
    changesLivePage: true,
  });
});

it("starts with quick entry and keeps creation available on a read-only catalog", async () => {
  const { run, projects } = setup();
  await using _screen = await render(
    <Dialog open>
      <DialogPopup>
        <SourceProduct
          projects={projects}
          shop={shop}
          initial=""
          loaded={null}
          failed={false}
          open={vi.fn()}
          close={vi.fn()}
        />
      </DialogPopup>
    </Dialog>,
  );
  await expect.element(page.getByLabelText("CJ API key")).not.toBeInTheDocument();
  await expect.element(page.getByRole("button", { name: "Make a video" })).toBeDisabled();
  await page.getByLabelText("Product title").fill("Ridge lamp");
  await expect.element(page.getByRole("button", { name: "Make a video" })).toBeEnabled();
  await expect.element(page.getByRole("button", { name: "Make an image" })).toBeEnabled();
  await expect.element(page.getByRole("button", { name: "Review draft" })).not.toBeInTheDocument();
  await expect
    .element(page.getByText("Add in Shopify"))
    .toHaveAttribute("href", "https://admin.shopify.com/store/atlas/products/new");
  expect(run).not.toHaveBeenCalled();
});
