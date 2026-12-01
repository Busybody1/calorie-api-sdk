# Calorie API for Node.js

The official Node.js client for **Calorie API**, the [nutrition API](https://calorieapi.com/nutrition-api) for 6.8M+ foods. Search foods, look up barcodes, read full nutrient data, and calculate macro targets, portion nutrition and recipe totals from one small, typed, zero-dependency package.

- Docs: [calorieapi.com/docs](https://calorieapi.com/docs)
- Pricing: [calorieapi.com/pricing](https://calorieapi.com/pricing)
- Free API key: [calorieapi.com/auth/register](https://calorieapi.com/auth/register)
- Try it in the browser: [calorieapi.com/playground](https://calorieapi.com/playground)

Node 18 or newer. ESM. TypeScript types included. No runtime dependencies (it uses the built-in `fetch`).

## Install

```bash
npm install calorie-api
```

## Quick start

```js
import { CalorieApi } from 'calorie-api'

const api = new CalorieApi({ apiKey: process.env.CALORIE_API_KEY })

const { data } = await api.searchFoods('chicken breast', { limit: 5 })
for (const food of data) {
  console.log(food.id, food.name, food.calories_100g, 'kcal per 100 g')
}
```

If you leave out `apiKey`, the client reads the `CALORIE_API_KEY` environment variable. Requests go to `https://calorieapiadmin.com/api/v1` with your key in the `X-API-Key` header.

## Endpoints

| Method | HTTP endpoint |
| --- | --- |
| `searchFoods(query, options?)` | `GET /api/v1/search/foods` |
| `suggestFoods(query, options?)` | `GET /api/v1/search/suggest` |
| `lookupBarcode(barcode)` | `GET /api/v1/search/barcode/{upc}` |
| `getFood(foodId)` | `GET /api/v1/foods/{food_id}` |
| `calcMacros(params)` | `GET /api/v1/calc/macros` |
| `calcPortion(foodId, grams)` | `GET /api/v1/calc/portion` |
| `calcRecipe(ingredients, options?)` | `POST /api/v1/calc/recipe` |

Every method returns a Promise of the parsed JSON response. Response fields use the API's own snake_case names, and they are fully typed in `index.d.ts`. Every method also accepts an optional `{ signal }` (an `AbortSignal`) as its last argument.

### Search foods

```js
const page = await api.searchFoods('greek yogurt', {
  limit: 10,
  skip: 0,
  verifiedOnly: true,
  maxCalories: 120,
})

console.log(page.total)
const [first] = page.data
console.log(first.name, first.brand_name)
console.log(first.calories_100g, first.protein_100g, first.carbs_100g, first.fat_100g)
console.log(first.nutrients)
```

Returns `{ data, total, skip, limit }`. Each result has per 100 g values (`calories_100g`, `protein_100g`, `carbs_100g`, `fat_100g`, `fiber_100g`, `sugar_100g`), a `nutrients` array, serving info and a `meal` object scaled to the default serving.

Search options:

| Option | API parameter | Notes |
| --- | --- | --- |
| `limit` | `limit` | 1 to 100, default 30. Your plan caps the results per search. |
| `skip` | `skip` | Offset for paging |
| `matchMode` | `match_mode` | `'any'` (default) or `'all'` words |
| `verifiedOnly` | `verified_only` | Only verified foods |
| `brand`, `brandId` | `brand`, `brand_id` | Filter by brand |
| `category`, `categoryId` | `category`, `category_id` | Filter by category |
| `nutrientId`, `minAmount`, `maxAmount` | `nutrient_id`, `min_amount`, `max_amount` | Require a nutrient in a range |
| `minCalories`, `maxCalories` | `min_calories`, `max_calories` | Calories per 100 g |
| `minProtein`, `maxProtein` | `min_protein`, `max_protein` | Grams per 100 g |
| `minCarbs`, `maxCarbs` | `min_carbs`, `max_carbs` | Grams per 100 g |
| `minFat`, `maxFat` | `min_fat`, `max_fat` | Grams per 100 g |

An empty query (`''`) returns common foods.

### Autocomplete

```js
const suggestions = await api.suggestFoods('chi', { limit: 8 })
// [{ id, name, brand_name }, ...]
```

### Barcode lookup

```js
const product = await api.lookupBarcode('3017620422003')
console.log(product.product.name, product.product.brand)
console.log(product.nutrition_per_100g.energy_kcal, product.nutrition_per_100g.protein_g)
console.log(product.micronutrients_per_100g)
```

UPC and EAN codes are accepted. Spaces and dashes are removed before the request. An unknown barcode throws a `CalorieApiError` with status 404.

### Food details

```js
const food = await api.getFood(first.id)
console.log(food.name, food.nutrients, food.barcodes, food.verified_portions)
```

### Macro targets (TDEE)

```js
const macros = await api.calcMacros({
  age: 28,
  gender: 'male',
  weightKg: 80,
  heightCm: 178,
  activity: 'moderately_active',
  goal: 'maintain',
})

console.log(macros.bmr, macros.tdee)
console.log(macros.daily_targets)
// { calories, protein_g, carbohydrates_g, fat_g }
```

`gender` is `'male'` or `'female'`. `activity` is `'sedentary'`, `'lightly_active'`, `'moderately_active'`, `'very_active'` or `'extra_active'`. `goal` is `'lose'`, `'maintain'` or `'gain'`. The API uses the Mifflin-St Jeor formula.

### Portion nutrition

```js
const portion = await api.calcPortion(first.id, 150)
console.log(portion.food_name, portion.requested_grams, portion.nutrition)
// nutrition: { calories, protein_g, carbohydrates_g, fat_g, fiber_g, sugars_g, saturated_fat_g, sodium_g }
```

### Recipe nutrition

```js
const recipe = await api.calcRecipe(
  [
    { foodId: 12345, grams: 300 },
    { foodId: 67890, grams: 200 },
  ],
  { servings: 4 }
)

console.log(recipe.total.calories, recipe.per_serving.calories, recipe.ingredients_resolved)
```

Up to 50 ingredients and 1 to 100 servings (default 1). `ingredients_resolved` counts the ingredients found in the database.

## Error handling

Every failure throws a `CalorieApiError`:

```js
import { CalorieApi, CalorieApiError } from 'calorie-api'

try {
  await api.getFood(999999999)
} catch (error) {
  if (error instanceof CalorieApiError) {
    console.log(error.message)    // "Calorie API returned 404: Food not found"
    console.log(error.status)     // 404, or null when no response arrived
    console.log(error.kind)       // "http_error"
    console.log(error.detail)     // the API's "detail" value
    console.log(error.retryAfter) // seconds to wait, from Retry-After, or null
  } else {
    throw error
  }
}
```

| `kind` | When |
| --- | --- |
| `http_error` | The API answered with a non-2xx status. `message` includes the status and the API's error message. |
| `timeout` | No response within `timeoutMs` |
| `network_error` | DNS, TLS or connection failure |
| `aborted` | Your `AbortSignal` cancelled the request |
| `invalid_response` | A 2xx response that was not JSON |
| `invalid_argument` | A bad argument, caught before any request was sent |

Common statuses: `401` for a missing or wrong key, `402` when your monthly quota is used up, `403` when your plan does not cover the request, `404` when a food or barcode is not found, `422` for out-of-range parameters (the message lists each field), and `429` when you go over your plan's per-minute rate limit.

## Configuration

```js
const api = new CalorieApi({
  apiKey: 'your_key',
  timeoutMs: 10000,
  baseUrl: 'https://calorieapiadmin.com',
  fetch: customFetch,
})
```

| Option | Default | Notes |
| --- | --- | --- |
| `apiKey` | `process.env.CALORIE_API_KEY` | Your Calorie API key |
| `timeoutMs` | `30000` | Per request timeout in milliseconds |
| `baseUrl` | `https://calorieapiadmin.com` | API origin, without `/api/v1`. Must be https, except for localhost. |
| `fetch` | global `fetch` | Any fetch compatible function, for proxies or tests |
| `demo` | `false` | Use the keyless public demo when no key is set |

The client never follows redirects, so your key is only sent to the host you configured.

### Public demo (no key)

```js
const demo = new CalorieApi({ demo: true })
const { data } = await demo.searchFoods('apple', { limit: 5 })
```

The demo uses the `/api/v1/public/...` routes, which are limited to 30 requests per hour per IP address and one request per second, with at most 10 results per search. Use it to try the API, then switch to a free key.

## Pricing

The free tier includes 1,000 API calls a month. Paid plans start at $15 a month for 20,000 calls. Each plan also sets a rate limit and a cap on results per search (20 foods per search on the free plan). Commercial apps need the Plus or Enterprise plan. See [calorieapi.com/pricing](https://calorieapi.com/pricing) for current plans.

## Links

- [Nutrition API overview](https://calorieapi.com/nutrition-api)
- [API documentation](https://calorieapi.com/docs)
- [Pricing](https://calorieapi.com/pricing)
- [Get a free API key](https://calorieapi.com/auth/register)

## License

MIT. Copyright (c) 2026 BusyBody FIT LTD.
