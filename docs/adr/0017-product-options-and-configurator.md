# 0017. Product options and configurator: accessories as products, add-on groups

- **Status:** Proposed
- **Date:** 2026-12-28
- **Deciders:** @wladimir1982, Claude
- **Issue:** #67

## Context

Customers should be able to put a gift together on the product page: a crocheted cat with or without glasses, with or without a bed (sometimes more than one), and optionally a gift box so the present is ready to hand over. The same pattern appears elsewhere: a bunny with a basket and a blanket, a pug with glasses and a box. The admin catalog screens (E2) depend on this, because it changes the product form.

What the catalog has today (#53, #54): a product with translations (name, slug, description, SEO) and one or more variants, each with its own price, stock and label ("Różowy"). That covers a hedgehog in three colours. It does not cover paid accessories.

What we know from the assortment and from @wladimir1982:

- **Each cat is its own product card.** Cats of one body colour can have faces and ears in other colours, so a card is one design; colour variants inside a card stay possible for simpler toys (hedgehogs, beavers, bunnies).
- **Accessories cost extra, at the same price for every toy:** the price is the toy's price plus the price of each accessory. Toys of different colours cost the same, and so do beds.
- **A cat can come with more than one bed; a gift box only once.** The box size depends on the size of the toy.
- **Beds and boxes are not sold on their own.**
- **Some stock exists and grows every day**; other items are made to order. Colours and accessories will change often while we test the market.
- **Personalised text** (an angel with a name) is handled by e-mail quotes for now, like corporate orders.
- **Descriptions** should allow simple formatting, and toys may get **stories** later.

Constraints: prices and stock are re-validated on the server at checkout and the cache is never the source of truth for money (ADR-0002); money is integer minor units (ADR-0004); stock changes only through the stock functions and are logged in `stock_movements` (ADR-0005); media follows ADR-0011.

## Options

### Option A — Accessories are products of their own kind, linked through add-on groups

A bed, glasses or a gift box is a product with `kind = accessory` and its own variants (colours, box sizes), so it reuses price, stock, availability, stock movements, translations and media. A toy lists the accessories it offers in **add-on groups**.

- **Pros:** components are counted the way they exist (one box stock shared by every toy); no duplicated price, stock or media code; adding a bed colour means adding one variant, and every cat that offers beds gets it.
- **Cons:** an extra product kind to keep out of storefront listings, search and sitemaps; selection rules in a new table.

### Option B — A separate accessories table

- **Pros:** accessories never get mixed up with products.
- **Cons:** price, stock, availability, stock movements, translations and media all have to be built a second time.

### Option C — Every combination is a variant

- **Pros:** no new concepts.
- **Cons:** 3 cat colours × 4 bed choices × box yes/no is already 24 variants per card; stock would be counted per combination, although beds and boxes are separate things on a shelf; every new bed colour multiplies the variants of every cat.

### Option D — Price modifiers without stock

Options that only add a price, as in many shop builders.

- **Pros:** simple.
- **Cons:** no stock or "made to order" for beds and boxes, so the shop could sell a bed that does not exist.

## Criteria

| Criterion                                     | Weight | A    | B    | C    | D    |
| --------------------------------------------- | ------ | ---- | ---- | ---- | ---- |
| Matches real stock (components counted apart) | high   | yes  | yes  | no   | no   |
| Reuses catalog, stock and media code          | high   | yes  | no   | yes  | part |
| Easy to add or remove colours while testing   | high   | yes  | yes  | no   | yes  |
| Server-side price and stock checks (ADR-0002) | high   | yes  | yes  | yes  | part |
| Simple to edit from the phone                 | medium | good | good | poor | good |
| Amount of new code                            | medium | low  | high | none | low  |

## Decision

We choose **Option A: accessories are products of kind `accessory`, offered by a product through add-on groups.**

### Accessories

1. `products.kind` is `product` (default) or `accessory`. An accessory has the usual variants, prices, stock, availability, translations and photos, and its photos may have transparent backgrounds (ADR-0011).
2. **Accessories are never sold alone:** they have no product page and never appear in listings, search, collections, sitemaps or feeds. They can be added to an order only as part of a product.
3. One accessory variant can be offered by many products. Its stock is shared, so a gift box of size M in stock serves every toy that offers it.
4. An accessory variant's price is the same wherever it is offered. A per-product price is not supported.

### Add-on groups

1. A product has zero or more **add-on groups**, ordered, each with a label in every enabled locale ("Legowisko", "Okulary", "Pudełko prezentowe").
2. A group lists **choices**; each choice points to one accessory variant (for example "Legowisko szare"). Groups and choices are edited on the product, so a new bed colour is offered by adding a choice.
3. Rules per group:
   - **`maxChoices`**: how many different choices can be picked (1 for "one bed colour", more for "several beds");
   - **`maxQuantity`** per choice: how many of one choice (2 beds of the same colour);
   - **`required`**: false by default; nothing is required for the current assortment.

   Examples: glasses `maxChoices 1, maxQuantity 1`; gift box `maxChoices 1, maxQuantity 1`, with the box size that fits this toy as its only choice; beds `maxChoices 3, maxQuantity 3`.

4. **A choice is offered only while its accessory is published and its variant is live and available.** A choice that is out of stock and not made to order is shown as unavailable, not hidden, so the page does not jump.
5. Publishing a product checks its groups: every group has a label in every enabled locale and at least one live choice with a price.

### Price, stock and orders

1. **The price of a configured item** is the variant's price plus the price of every chosen accessory times its quantity; the line total multiplies that by the line quantity. The storefront shows the toy's own price in listings and a live total on the product page; the API recalculates both at checkout.
2. A cart line is identified by the variant and its sorted choices with quantities. Adding the same configuration again increases the quantity.
3. **Stock** is reserved and deducted for the variant and for each accessory variant in one transaction, with the existing stock functions. The order line stores a snapshot of names and prices of the variant and every chosen accessory.
4. **Lead time** of a configured item is the longest lead time of its made-to-order parts.

### Photos of combinations

1. A product photo may be **tagged** with a variant and with add-on choices (for example "pink cat + grey bed").
2. The product page shows the photo whose tags match the current choice best; without a match it shows the variant's photo and the chosen accessories as small pictures next to it. Changing a choice swaps the photo with a short transition (details in ADR-0013).
3. **Layered pictures** (toy and accessories composed on transparent backgrounds in the browser) are an E7 feature, starting with angels; they need photos taken from one angle and scale.

### Description and story

1. **Description** per locale supports a small Markdown subset: paragraphs, bold, italic and lists. It is validated in `packages/contracts` and rendered safely (no HTML from the text).
2. An optional **story** per locale with the same formatting, shown in its own section on the product page ("Historia Kici"). AI drafts of stories are an E7 feature, always reviewed by a person.

### Out of scope

- **Personalised text** (names on angels) and corporate orders: quotes by e-mail. A text add-on can be added later by a new ADR.
- Discounts for sets.

## Consequences

- **Positive:**
  - Gifts can be put together on the product page, with real stock for every part.
  - A new bed colour or box size is one new variant, offered by any toy in a few taps.
  - Price, stock, translations and media code is reused; checkout keeps checking money on the server.
- **Negative / accepted trade-offs:**
  - Storefront queries must always exclude accessories.
  - Order lines become structured (variant plus chosen accessories), which the order, invoice and fair-sale code (E5, E8) must handle.
  - Accessory prices cannot differ per toy; if that is ever needed, a price per choice can be added.
- **Follow-ups:**
  - E2 tasks: `products.kind` and add-on tables (migration); add-on groups in the admin API and contracts; photo tags; description format and the story field.
  - Admin catalog screens: accessories, add-on groups on the product form, photo tags, description and story editors.
  - E3: product page configurator with live total, accessible groups (radio, checkbox, number fields from React Aria Components, ADR-0012); listings and search without accessories.
  - E5: cart and checkout with configured lines and stock for every part.
  - E7: layered pictures; AI drafts of stories.
