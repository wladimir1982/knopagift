// The product list, the create form and the product page (#78).
import type { AdminCategory, AdminProduct, AdminProductListItem } from "@knopagift/contracts";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { format } from "./i18n/format";
import { messages } from "./i18n/messages";
import { ME, fakeApi, json, me, problem, renderApp } from "./testing/harness";

const texts = messages.products;
const CATEGORIES = "GET /v1/admin/categories";
const CREATE = "POST /v1/admin/products";
const id = (n: number) => `0198c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const list = (query: string) => `GET /v1/admin/products?${query}`;
const PRODUCTS = list("kind=product&page=1");
const ACCESSORIES = list("kind=accessory&page=1");
const searchFor = (text: string) =>
  list(new URLSearchParams({ search: text, kind: "product", page: "1" }).toString());

const at = "2026-12-29T10:00:00.000Z";

// Clearly fake placeholders (CLAUDE.md, rule 8).
function item(n: number, extra: Partial<AdminProductListItem> = {}): AdminProductListItem {
  return {
    id: id(n),
    kind: "product",
    status: "draft",
    availability: "in_stock",
    categoryId: null,
    variants: [{ id: id(900 + n), sku: null, price: null, stock: 0, labels: {} }],
    version: 1,
    updatedAt: at,
    names: { uk: `Тестовий товар ${n}` },
    thumbnail: null,
    ...extra,
  };
}

function page(items: AdminProductListItem[], total = items.length, number = 1) {
  return json({ items, page: number, limit: 24, total });
}

function category(n: number, name: string, parentId: string | null = null): AdminCategory {
  const translations = {
    uk: { name, slug: `test-${n}`, description: null, seoTitle: null, seoDescription: null },
  };
  return {
    id: id(n),
    parentId,
    position: 0,
    translations,
    version: 1,
    createdAt: at,
    updatedAt: at,
  };
}

function product(n: number, extra: Partial<AdminProduct> = {}): AdminProduct {
  const { names: _names, thumbnail: _thumbnail, ...rest } = item(n);
  const uk = {
    name: `Тестовий товар ${n}`,
    slug: `testovyi-tovar-${n}`,
    description: null,
    story: null,
    seoTitle: null,
    seoDescription: null,
  };
  return {
    ...rest,
    leadTimeDays: null,
    collectionIds: [],
    translations: { uk },
    addonGroups: [],
    archivedAt: null,
    createdAt: at,
    ...extra,
  };
}

function open(path: string, routes: Parameters<typeof fakeApi>[0] = {}) {
  const api = fakeApi({ [ME]: json(me), [CATEGORIES]: json({ items: [] }), ...routes });
  return { api, app: renderApp(path) };
}

async function choose(label: string, option: string) {
  await userEvent.click(screen.getByRole("button", { name: new RegExp(label) }));
  await userEvent.click(await screen.findByRole("option", { name: option }));
}

/** The choices of the form; the theme switch below it has radio buttons too. */
const radios = () =>
  within(
    screen.getByRole("radiogroup", { name: new RegExp(messages.newProduct.availability) }),
  ).getAllByRole("radio");

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the product list", () => {
  it("shows the picture, name, status, price and stock of each product", async () => {
    const variant = (n: number, amount: number, stock: number) => ({
      id: id(n),
      sku: null,
      price: { amount, currency: "PLN" as const },
      stock,
      labels: {},
    });
    open("/products", {
      [PRODUCTS]: page([
        item(1, {
          status: "published",
          variants: [variant(11, 4200, 2), variant(12, 3950, 1)],
          thumbnail: {
            url: "https://media.invalid/test-320.webp",
            width: 320,
            height: 240,
            dominantColor: "#a1b2c3",
          },
        }),
        item(2, { names: { pl: "Produkt testowy" } }),
      ]),
    });

    const [first, second] = await screen.findAllByRole("listitem");
    if (!first || !second) throw new Error("Two rows are expected");
    expect(within(first).getByRole("link", { name: "Тестовий товар 1" })).toBeTruthy();
    expect(within(first).getByText(messages.productStatuses.published)).toBeTruthy();
    expect(within(first).getByText(/^від 39,50/)).toBeTruthy();
    expect(within(first).getByText("На складі: 3")).toBeTruthy();
    expect(within(first).queryByText(texts.noUkrainian)).toBeNull();
    // Its size and colour are known before the picture loads.
    const image = first.querySelector("img");
    expect(image?.getAttribute("width")).toBe("320");
    expect(image?.getAttribute("height")).toBe("240");
    expect(image?.style.backgroundColor).toBe("rgb(161, 178, 195)");

    expect(within(second).getByRole("link", { name: "Produkt testowy" }).lang).toBe("pl");
    expect(within(second).getByText(texts.noUkrainian)).toBeTruthy();
    expect(within(second).getByText(texts.noPrice)).toBeTruthy();
    expect(screen.getByText(format(texts.found, { total: "2" }))).toBeTruthy();
  });

  it("switches to accessories with the keyboard and resets the search and filters", async () => {
    const { app } = open("/products?search=кіт&status=draft&availability=on_request&page=2", {
      [list(
        new URLSearchParams({
          search: "кіт",
          status: "draft",
          availability: "on_request",
          kind: "product",
          page: "2",
        }).toString(),
      )]: page([], 0, 2),
      [ACCESSORIES]: page([item(3, { kind: "accessory", names: { uk: "Тестовий аксесуар" } })]),
    });
    (await screen.findByRole("tab", { name: texts.kinds.product })).focus();
    await userEvent.keyboard("{ArrowRight}");

    expect(await screen.findByRole("link", { name: "Тестовий аксесуар" })).toBeTruthy();
    expect(app.location()).toBe("/products?kind=accessory");
    expect(screen.getByLabelText<HTMLInputElement>(texts.filters.search).value).toBe("");
    expect(screen.getByRole("button", { name: texts.filters.open })).toBeTruthy();
    expect(screen.getByRole("link", { name: texts.create.accessory }).getAttribute("href")).toBe(
      "/products/new?kind=accessory",
    );
  });

  it("searches after a pause and leaves one step for Back", async () => {
    const { api, app } = open("/", {
      "GET /v1/public/health": json({ status: "ok" }),
      [PRODUCTS]: page([item(1), item(2)]),
      [searchFor("кіт")]: page([item(2)]),
    });
    await userEvent.click(await screen.findByRole("link", { name: messages.nav.products }));
    await userEvent.type(await screen.findByLabelText(texts.filters.search), "кіт");

    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(1));
    expect(app.router.state.location.search).toMatchObject({ search: "кіт" });
    // Not one request for every letter.
    expect(api.calls.filter(({ route }) => route.includes("search="))).toHaveLength(1);

    app.router.history.back();
    expect(await screen.findByRole("heading", { name: messages.home.title })).toBeTruthy();
  });

  it("keeps everything when the open tab is pressed again", async () => {
    const { app } = open("/products?search=кіт&status=draft", {
      [list(
        new URLSearchParams({
          search: "кіт",
          status: "draft",
          kind: "product",
          page: "1",
        }).toString(),
      )]: page([item(1)]),
    });
    await screen.findByRole("link", { name: "Тестовий товар 1" });
    await userEvent.click(screen.getByRole("tab", { name: texts.kinds.product }));
    expect(app.router.state.location.search).toMatchObject({ search: "кіт", status: "draft" });
    expect(screen.getByLabelText<HTMLInputElement>(texts.filters.search).value).toBe("кіт");
  });

  it("forgets a search that is still being typed when the tab changes", async () => {
    const { api, app } = open("/products", { [PRODUCTS]: page([]), [ACCESSORIES]: page([]) });
    await userEvent.type(await screen.findByLabelText(texts.filters.search), "кіт");
    await userEvent.click(screen.getByRole("tab", { name: texts.kinds.accessory }));
    await screen.findByText(texts.empty.accessory);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(app.location()).toBe("/products?kind=accessory");
    expect(api.calls.some(({ route }) => route.includes("search="))).toBe(false);
  });

  it("offers the reset also when something is found", async () => {
    const { app } = open("/products?status=draft", {
      [list("status=draft&kind=product&page=1")]: page([item(1)]),
      [PRODUCTS]: page([item(1), item(2)]),
    });
    await screen.findByRole("link", { name: "Тестовий товар 1" });
    await userEvent.click(screen.getByRole("button", { name: texts.resetFilters }));
    expect(await screen.findByRole("link", { name: "Тестовий товар 2" })).toBeTruthy();
    expect(app.location()).toBe("/products");
    expect(screen.queryByRole("button", { name: texts.resetFilters })).toBeNull();
  });

  it("searches at once on Enter, and a reset forgets what is not sent yet", async () => {
    const { api, app } = open("/products?status=draft", {
      [list("status=draft&kind=product&page=1")]: page([]),
      [PRODUCTS]: page([item(1)]),
      [searchFor("кіт")]: page([]),
    });
    const reset = await screen.findByRole("button", { name: texts.resetFilters });
    await userEvent.type(screen.getByLabelText(texts.filters.search), "кіт");
    await userEvent.click(reset);
    await screen.findByRole("link", { name: "Тестовий товар 1" });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(app.location()).toBe("/products");
    expect(api.calls.some(({ route }) => route.includes("search="))).toBe(false);

    await userEvent.type(screen.getByLabelText(texts.filters.search), "кіт{Enter}");
    expect(app.router.state.location.search).toMatchObject({ search: "кіт" });
  });

  it("shows the search of the URL when Back or a reset changes it", async () => {
    const { app } = open("/products?search=старе", {
      [PRODUCTS]: page([item(1)]),
      [searchFor("старе")]: page([]),
    });
    const input = () => screen.getByLabelText<HTMLInputElement>(texts.filters.search);
    await screen.findByLabelText(texts.filters.search);
    expect(input().value).toBe("старе");
    await userEvent.click(await screen.findByRole("button", { name: texts.resetFilters }));
    expect(await screen.findByRole("link", { name: "Тестовий товар 1" })).toBeTruthy();
    expect(input().value).toBe("");
    // The pressed button is gone: the focus is on the summary, not lost.
    expect(document.activeElement?.getAttribute("role")).toBe("status");

    app.router.history.back();
    await waitFor(() => expect(input().value).toBe("старе"));
  });

  it("filters by status and category and counts the filters on the button", async () => {
    const parent = category(21, "Тестова категорія");
    const child = category(22, "Тестова підкатегорія", parent.id);
    const { app } = open("/products?page=2", {
      [CATEGORIES]: json({ items: [parent, child] }),
      [list("kind=product&page=2")]: page([item(1)], 30, 2),
      [list("status=archived&kind=product&page=1")]: page([item(4, { status: "archived" })]),
      [list(`status=archived&kind=product&categoryId=${child.id}&page=1`)]: page([]),
    });
    const button = await screen.findByRole("button", { name: texts.filters.open });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    await userEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");

    await choose(texts.filters.status, texts.filters.statuses.archived);
    expect(await screen.findByRole("link", { name: "Тестовий товар 4" })).toBeTruthy();
    expect(app.location()).toBe("/products?status=archived");

    await choose(texts.filters.category, "Тестова категорія / Тестова підкатегорія");
    expect(await screen.findByText(texts.nothingFound)).toBeTruthy();
    const count = format(texts.filters.openWithCount, { count: "2" });
    expect(screen.getByRole("button", { name: count })).toBeTruthy();
  });

  it("goes through the pages and keeps the filters", async () => {
    const { app } = open("/products?status=draft", {
      [list("status=draft&kind=product&page=1")]: page([item(1)], 25),
      [list("status=draft&kind=product&page=2")]: page([item(2)], 25, 2),
    });
    await userEvent.click(await screen.findByRole("link", { name: texts.nextPage }));
    expect(await screen.findByRole("link", { name: "Тестовий товар 2" })).toBeTruthy();
    expect(app.location()).toBe("/products?status=draft&page=2");
    expect(document.activeElement?.textContent).toContain("Сторінка 2 з 2");
    expect(screen.queryByRole("link", { name: texts.nextPage })).toBeNull();

    await userEvent.click(screen.getByRole("link", { name: texts.previousPage }));
    expect(await screen.findByRole("link", { name: "Тестовий товар 1" })).toBeTruthy();
    expect(app.location()).toBe("/products?status=draft");
  });

  it("leads back from a page that no longer exists", async () => {
    open("/products?page=9", { [list("kind=product&page=9")]: page([], 30, 9) });
    expect(await screen.findByText(texts.noSuchPage)).toBeTruthy();
    const link = screen.getByRole("link", { name: texts.previousPage });
    expect(link.getAttribute("href")).toBe("/products?page=2");
  });

  it("says that there is nothing yet", async () => {
    open("/products", { [PRODUCTS]: page([]) });
    expect(await screen.findByText(texts.empty.product)).toBeTruthy();
    expect(screen.queryByRole("button", { name: texts.resetFilters })).toBeNull();
  });

  it("explains an error and loads again", async () => {
    open("/products", {
      [PRODUCTS]: [() => problem(403, "forbidden"), page([item(1)])],
    });
    expect((await screen.findByRole("alert")).textContent).toBe(messages.errors.api.forbidden);
    await userEvent.click(screen.getByRole("button", { name: messages.common.retry }));
    expect(await screen.findByRole("link", { name: "Тестовий товар 1" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.activeElement?.getAttribute("role")).toBe("status");
  });
});

describe("creating", () => {
  const created = product(5, { kind: "accessory", availability: "made_to_order" });

  it("creates an accessory from its name and availability and opens it", async () => {
    const { api, app } = open("/products?kind=accessory", {
      [ACCESSORIES]: page([]),
      [CREATE]: () => Response.json(created, { status: 201 }),
      [`GET /v1/admin/products/${created.id}`]: json(created),
    });
    await userEvent.click(await screen.findByRole("link", { name: texts.create.accessory }));
    await screen.findByRole("heading", { name: messages.newProduct.title.accessory });
    expect(radios()).toHaveLength(2);

    await userEvent.type(
      screen.getByRole("textbox", { name: new RegExp(messages.newProduct.name) }),
      " Тестовий товар 5 ",
    );
    await userEvent.click(
      screen.getByRole("radio", { name: messages.availabilities.made_to_order }),
    );
    await userEvent.click(screen.getByRole("button", { name: messages.newProduct.submit }));

    expect(await screen.findByRole("heading", { name: "Тестовий товар 5" })).toBeTruthy();
    expect(api.to(CREATE).map(({ body }) => body)).toEqual([
      {
        kind: "accessory",
        availability: "made_to_order",
        translations: { uk: { name: "Тестовий товар 5" } },
      },
    ]);
    expect(app.location()).toBe(`/products/${created.id}`);
    // Back leads to the list, not to the form.
    app.router.history.back();
    expect(await screen.findByText(texts.empty.accessory)).toBeTruthy();
  });

  it("asks for what is missing and focuses it", async () => {
    const { api } = open("/products/new");
    const name = await screen.findByRole("textbox", { name: new RegExp(messages.newProduct.name) });
    const submit = screen.getByRole("button", { name: messages.newProduct.submit });
    expect(radios()).toHaveLength(4);

    await userEvent.click(submit);
    expect(await screen.findByText(messages.newProduct.nameInvalid)).toBeTruthy();
    expect(screen.getByText(messages.newProduct.availabilityMissing)).toBeTruthy();
    expect(document.activeElement).toBe(name);

    // No slug can be made from this name, and the form has no field for one.
    await userEvent.click(screen.getByRole("radio", { name: messages.availabilities.in_stock }));
    await userEvent.type(name, "!!!");
    await userEvent.click(submit);
    expect(await screen.findByText(messages.newProduct.nameInvalid)).toBeTruthy();
    expect(document.activeElement).toBe(name);
    expect(api.to(CREATE)).toEqual([]);
  });

  it("clears each error as soon as its field is right", async () => {
    open("/products/new");
    const name = await screen.findByRole("textbox", { name: new RegExp(messages.newProduct.name) });
    await userEvent.click(screen.getByRole("button", { name: messages.newProduct.submit }));
    await screen.findByText(messages.newProduct.nameInvalid);

    await userEvent.type(name, "Т");
    await waitFor(() => expect(screen.queryByText(messages.newProduct.nameInvalid)).toBeNull());
    expect(screen.getByText(messages.newProduct.availabilityMissing)).toBeTruthy();
    await userEvent.click(screen.getByRole("radio", { name: messages.availabilities.in_stock }));
    await waitFor(() =>
      expect(screen.queryByText(messages.newProduct.availabilityMissing)).toBeNull(),
    );

    // And comes back when the name is wrong again: no slug can be made from it.
    await userEvent.clear(name);
    await userEvent.type(name, "!");
    expect(await screen.findByText(messages.newProduct.nameInvalid)).toBeTruthy();
  });

  it("keeps what is typed when the connection is lost", async () => {
    open("/products/new");
    const name = await screen.findByRole<HTMLInputElement>("textbox", {
      name: new RegExp(messages.newProduct.name),
    });
    await userEvent.type(name, "Тест");
    await userEvent.click(screen.getByRole("radio", { name: messages.availabilities.in_stock }));
    await userEvent.click(screen.getByRole("button", { name: messages.newProduct.submit }));
    expect((await screen.findByRole("alert")).textContent).toBe(messages.errors.network);
    expect(name.value).toBe("Тест");
  });
});

describe("the product page", () => {
  it.each([
    ["in_stock", 0, true],
    ["in_stock", 3, false],
    ["made_to_order", null, false],
  ] as const)("explains an empty stock: %s, %s", async (availability, stock, explained) => {
    const variants = [{ id: id(906), sku: null, price: null, stock, labels: {} }];
    open(`/products/${id(6)}`, {
      [`GET /v1/admin/products/${id(6)}`]: json(product(6, { availability, variants })),
    });
    await screen.findByRole("heading", { name: "Тестовий товар 6" });
    expect(screen.queryByText(messages.product.stockHint) !== null).toBe(explained);
  });

  it("says when there is no such product", async () => {
    open(`/products/${id(404)}`, {
      [`GET /v1/admin/products/${id(404)}`]: () => problem(404, "not_found"),
    });
    expect(
      await screen.findByRole("heading", { name: messages.common.notFoundTitle }),
    ).toBeTruthy();
  });
});
