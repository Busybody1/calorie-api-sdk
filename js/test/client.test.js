import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, test } from 'node:test'
import {
  CalorieApi,
  CalorieApiError,
  DEFAULT_BASE_URL,
  VERSION,
  normalizeRapidapiHost,
} from '../index.js'

function jsonResponse(body, init = {}) {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    statusText: init.statusText,
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
  })
}

function mockFetch(...outcomes) {
  const calls = []
  const fetch = async (url, init) => {
    calls.push({ url: new URL(url), init })
    const next = outcomes.shift()
    if (next === undefined) throw new Error('no mocked response left')
    if (typeof next === 'function') return next(url, init)
    if (next instanceof Error) throw next
    return next
  }
  return { fetch, calls }
}

function client(fetch, options = {}) {
  return new CalorieApi({ apiKey: 'test-key', fetch, ...options })
}

async function rejectsWith(promise, expected) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof CalorieApiError, `expected CalorieApiError, got ${error}`)
    for (const [key, value] of Object.entries(expected)) {
      if (value instanceof RegExp) assert.match(error[key], value)
      else assert.deepEqual(error[key], value)
    }
    return true
  })
}

let savedEnvKey

beforeEach(() => {
  savedEnvKey = process.env.CALORIE_API_KEY
  delete process.env.CALORIE_API_KEY
})

afterEach(() => {
  if (savedEnvKey === undefined) delete process.env.CALORIE_API_KEY
  else process.env.CALORIE_API_KEY = savedEnvKey
})

describe('configuration', () => {
  test('throws a clear error when no key and no demo flag are given', () => {
    assert.throws(
      () => new CalorieApi({ fetch: async () => jsonResponse({}) }),
      (error) => error instanceof CalorieApiError && error.kind === 'invalid_argument' && /CALORIE_API_KEY/.test(error.message)
    )
  })

  test('reads CALORIE_API_KEY from the environment', async () => {
    process.env.CALORIE_API_KEY = 'env-key'
    const { fetch, calls } = mockFetch(jsonResponse({ data: [], total: 0, skip: 0, limit: 5 }))
    const api = new CalorieApi({ fetch })
    assert.equal(api.mode, 'direct')
    await api.searchFoods('apple')
    assert.equal(calls[0].init.headers['X-API-Key'], 'env-key')
  })

  test('direct mode uses the production origin and /api/v1', () => {
    const api = client(async () => jsonResponse({}))
    assert.equal(api.mode, 'direct')
    assert.equal(api.baseUrl, DEFAULT_BASE_URL)
    assert.equal(api.baseUrl, 'https://calorieapiadmin.com')
    assert.equal(api.timeoutMs, 30000)
  })

  test('demo mode uses /api/v1/public and sends no key', async () => {
    const { fetch, calls } = mockFetch(jsonResponse({ data: [], total: 0, skip: 0, limit: 5 }))
    const api = new CalorieApi({ demo: true, fetch })
    assert.equal(api.mode, 'demo')
    await api.searchFoods('apple', { limit: 5 })
    assert.equal(calls[0].url.origin + calls[0].url.pathname, 'https://calorieapiadmin.com/api/v1/public/search/foods')
    assert.equal(calls[0].init.headers['X-API-Key'], undefined)
  })

  test('an API key wins over demo: true', () => {
    const api = new CalorieApi({ apiKey: 'k', demo: true, fetch: async () => jsonResponse({}) })
    assert.equal(api.mode, 'direct')
  })

  test('RapidAPI mode targets the RapidAPI host with proxy headers', async () => {
    const { fetch, calls } = mockFetch(jsonResponse([]))
    const api = new CalorieApi({
      apiKey: 'ignored',
      rapidapiKey: 'rapid-key',
      rapidapiHost: 'calorie-api.p.rapidapi.com',
      fetch,
    })
    assert.equal(api.mode, 'rapidapi')
    assert.equal(api.baseUrl, 'https://calorie-api.p.rapidapi.com')
    await api.suggestFoods('chi')
    const { url, init } = calls[0]
    assert.equal(url.origin + url.pathname, 'https://calorie-api.p.rapidapi.com/api/v1/search/suggest')
    assert.equal(init.headers['X-RapidAPI-Key'], 'rapid-key')
    assert.equal(init.headers['X-RapidAPI-Host'], 'calorie-api.p.rapidapi.com')
    assert.equal(init.headers['X-API-Key'], undefined)
  })

  test('RapidAPI host must be a rapidapi.com host', () => {
    assert.equal(normalizeRapidapiHost('Calorie-API.p.rapidapi.com'), 'calorie-api.p.rapidapi.com')
    assert.equal(normalizeRapidapiHost('https://calorie-api.p.rapidapi.com/v1'), 'calorie-api.p.rapidapi.com')
    for (const bad of ['', 'evil.example', 'calorieapiadmin.com', 'evil.com#.rapidapi.com', 'https://x.rapidapi.com@evil.com', '.rapidapi.com']) {
      assert.throws(() => normalizeRapidapiHost(bad), CalorieApiError, bad)
    }
    assert.throws(() => new CalorieApi({ rapidapiKey: 'k', fetch: async () => jsonResponse({}) }), CalorieApiError)
  })

  test('baseUrl can be overridden and is validated', () => {
    const fetch = async () => jsonResponse({})
    assert.equal(client(fetch, { baseUrl: 'https://staging.example.com/' }).baseUrl, 'https://staging.example.com')
    assert.equal(client(fetch, { baseUrl: 'http://localhost:8000' }).baseUrl, 'http://localhost:8000')
    assert.throws(() => client(fetch, { baseUrl: 'http://example.com' }), CalorieApiError)
    assert.throws(() => client(fetch, { baseUrl: 'https://calorieapiadmin.com/api/v1' }), /without \/api\/v1/)
    assert.throws(() => client(fetch, { baseUrl: 'https://example.com?x=1' }), CalorieApiError)
    assert.throws(() => client(fetch, { baseUrl: 'not a url' }), CalorieApiError)
  })

  test('timeoutMs must be positive', () => {
    assert.throws(() => client(async () => jsonResponse({}), { timeoutMs: 0 }), CalorieApiError)
    assert.equal(client(async () => jsonResponse({}), { timeoutMs: 5000 }).timeoutMs, 5000)
  })
})

describe('endpoints', () => {
  test('searchFoods sends q, paging and filters with API parameter names', async () => {
    const page = { data: [{ id: 1, name: 'Apple' }], total: 1, skip: 0, limit: 5 }
    const { fetch, calls } = mockFetch(jsonResponse(page))
    const result = await client(fetch).searchFoods('  apple  ', {
      limit: 5,
      skip: 10,
      matchMode: 'all',
      verifiedOnly: true,
      brand: 'Tesco',
      categoryId: 3,
      minProtein: 10,
      maxCalories: 250.5,
    })
    assert.deepEqual(result, page)
    const { url, init } = calls[0]
    assert.equal(init.method, 'GET')
    assert.equal(url.origin + url.pathname, 'https://calorieapiadmin.com/api/v1/search/foods')
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      q: 'apple',
      limit: '5',
      skip: '10',
      match_mode: 'all',
      verified_only: 'true',
      brand: 'Tesco',
      category_id: '3',
      min_protein: '10',
      max_calories: '250.5',
    })
    assert.equal(init.headers['X-API-Key'], 'test-key')
    assert.equal(init.headers.Accept, 'application/json')
    assert.equal(init.headers['User-Agent'], `calorie-api-js/${VERSION}`)
    assert.equal(init.redirect, 'manual')
    assert.equal(init.body, undefined)
  })

  test('searchFoods skips undefined options and rejects unknown ones', async () => {
    const { fetch, calls } = mockFetch(jsonResponse({ data: [], total: 0, skip: 0, limit: 30 }))
    const api = client(fetch)
    await api.searchFoods('rice', { limit: undefined })
    assert.deepEqual(Object.fromEntries(calls[0].url.searchParams), { q: 'rice' })
    await rejectsWith(api.searchFoods('rice', { min_protein: 3 }), { kind: 'invalid_argument', message: /min_protein/ })
    await rejectsWith(api.searchFoods(42), { kind: 'invalid_argument' })
  })

  test('suggestFoods calls /search/suggest', async () => {
    const suggestions = [{ id: 7, name: 'Chicken breast', brand_name: null }]
    const { fetch, calls } = mockFetch(jsonResponse(suggestions))
    const api = client(fetch)
    assert.deepEqual(await api.suggestFoods('chi', { limit: 8 }), suggestions)
    assert.equal(calls[0].url.pathname, '/api/v1/search/suggest')
    assert.deepEqual(Object.fromEntries(calls[0].url.searchParams), { q: 'chi', limit: '8' })
    await rejectsWith(api.suggestFoods('   '), { kind: 'invalid_argument' })
  })

  test('lookupBarcode keeps digits only in the path', async () => {
    const product = { barcode: '3017620422003', product: { name: 'Nutella' } }
    const { fetch, calls } = mockFetch(jsonResponse(product))
    const api = client(fetch)
    assert.deepEqual(await api.lookupBarcode(' 3017620-422003 '), product)
    assert.equal(calls[0].url.pathname, '/api/v1/search/barcode/3017620422003')
    await rejectsWith(api.lookupBarcode('../admin'), { kind: 'invalid_argument' })
    await rejectsWith(api.lookupBarcode(3017620422003), { kind: 'invalid_argument' })
  })

  test('getFood calls /foods/{id} and validates the id', async () => {
    const { fetch, calls } = mockFetch(jsonResponse({ id: 12345, name: 'Oats', nutrients: [], barcodes: [] }))
    const api = client(fetch)
    const food = await api.getFood(12345)
    assert.equal(food.name, 'Oats')
    assert.equal(calls[0].url.pathname, '/api/v1/foods/12345')
    for (const bad of [0, -1, 1.5, '12', NaN]) {
      await rejectsWith(api.getFood(bad), { kind: 'invalid_argument' })
    }
  })

  test('calcMacros maps camelCase params to the API names', async () => {
    const targets = { bmr: 1780, tdee: 2759, activity_multiplier: 1.55, daily_targets: { calories: 2759 } }
    const { fetch, calls } = mockFetch(jsonResponse(targets))
    const api = client(fetch)
    const result = await api.calcMacros({
      age: 28,
      gender: 'male',
      weightKg: 80,
      heightCm: 178,
      activity: 'moderately_active',
      goal: 'maintain',
    })
    assert.equal(result.tdee, 2759)
    assert.equal(calls[0].url.pathname, '/api/v1/calc/macros')
    assert.deepEqual(Object.fromEntries(calls[0].url.searchParams), {
      age: '28',
      gender: 'male',
      weight_kg: '80',
      height_cm: '178',
      activity: 'moderately_active',
      goal: 'maintain',
    })
    await rejectsWith(api.calcMacros({ age: 28, gender: 'male' }), { kind: 'invalid_argument', message: /weightKg/ })
  })

  test('calcPortion sends food_id and grams', async () => {
    const { fetch, calls } = mockFetch(jsonResponse({ food_id: 5, food_name: 'Rice', requested_grams: 150, nutrition: {} }))
    const api = client(fetch)
    await api.calcPortion(5, 150)
    assert.equal(calls[0].url.pathname, '/api/v1/calc/portion')
    assert.deepEqual(Object.fromEntries(calls[0].url.searchParams), { food_id: '5', grams: '150' })
    await rejectsWith(api.calcPortion(5, Number.POSITIVE_INFINITY), { kind: 'invalid_argument' })
  })

  test('calcRecipe posts a JSON body with snake_case ingredients', async () => {
    const totals = { calories: 1, protein_g: 1, carbohydrates_g: 1, fat_g: 1, fiber_g: 1, sugars_g: 1 }
    const response = { servings: 4, total: totals, per_serving: totals, ingredients_resolved: 2 }
    const { fetch, calls } = mockFetch(jsonResponse(response), jsonResponse(response))
    const api = client(fetch)
    const result = await api.calcRecipe(
      [
        { foodId: 12345, grams: 300 },
        { foodId: 67890, grams: 200 },
      ],
      { servings: 4 }
    )
    assert.equal(result.ingredients_resolved, 2)
    const { url, init } = calls[0]
    assert.equal(init.method, 'POST')
    assert.equal(url.pathname, '/api/v1/calc/recipe')
    assert.equal(init.headers['Content-Type'], 'application/json')
    assert.deepEqual(JSON.parse(init.body), {
      ingredients: [
        { food_id: 12345, grams: 300 },
        { food_id: 67890, grams: 200 },
      ],
      servings: 4,
    })
    await api.calcRecipe([{ foodId: 1, grams: 50 }])
    assert.deepEqual(JSON.parse(calls[1].init.body), { ingredients: [{ food_id: 1, grams: 50 }] })
    await rejectsWith(api.calcRecipe([]), { kind: 'invalid_argument' })
    await rejectsWith(api.calcRecipe([{ food_id: 1, grams: 50 }]), { kind: 'invalid_argument', message: /foodId/ })
    await rejectsWith(api.calcRecipe([{ foodId: 1, grams: 50 }], { servings: 0 }), { kind: 'invalid_argument' })
  })
})

describe('errors', () => {
  test('HTTP errors carry the status and the API detail message', async () => {
    const { fetch } = mockFetch(jsonResponse({ detail: 'Invalid API key' }, { status: 401 }))
    await rejectsWith(client(fetch).searchFoods('apple'), {
      kind: 'http_error',
      status: 401,
      detail: 'Invalid API key',
      message: 'Calorie API returned 401: Invalid API key',
      retryAfter: null,
    })
  })

  test('404 from barcode lookup surfaces the API message', async () => {
    const { fetch } = mockFetch(jsonResponse({ detail: 'Food not found for barcode' }, { status: 404 }))
    await rejectsWith(client(fetch).lookupBarcode('0000000000000'), {
      status: 404,
      message: 'Calorie API returned 404: Food not found for barcode',
    })
  })

  test('validation errors are flattened into a readable message', async () => {
    const detail = [
      { type: 'greater_than', loc: ['query', 'weight_kg'], msg: 'Input should be greater than 0', input: '0' },
      { type: 'enum', loc: ['query', 'goal'], msg: "Input should be 'lose', 'maintain' or 'gain'" },
    ]
    const { fetch } = mockFetch(jsonResponse({ detail }, { status: 422 }))
    await rejectsWith(
      client(fetch).calcMacros({ age: 30, gender: 'male', weightKg: 0, heightCm: 170, activity: 'sedentary', goal: 'bulk' }),
      {
        status: 422,
        detail,
        message: "Calorie API returned 422: weight_kg: Input should be greater than 0; goal: Input should be 'lose', 'maintain' or 'gain'",
      }
    )
  })

  test('rate limit errors expose Retry-After in seconds', async () => {
    const { fetch } = mockFetch(
      jsonResponse({ detail: 'Rate limit exceeded' }, { status: 429, headers: { 'Retry-After': '42' } })
    )
    await rejectsWith(client(fetch).getFood(1), { status: 429, retryAfter: 42, message: /Rate limit exceeded/ })
  })

  test('non-JSON error bodies fall back to the status text', async () => {
    const { fetch } = mockFetch(new Response('<html>Bad gateway</html>', { status: 502, statusText: 'Bad Gateway' }))
    await rejectsWith(client(fetch).getFood(1), { status: 502, detail: null, message: 'Calorie API returned 502: Bad Gateway' })
  })

  test('redirects are refused instead of followed', async () => {
    const { fetch } = mockFetch(new Response(null, { status: 307, headers: { location: 'https://elsewhere.example/' } }))
    await rejectsWith(client(fetch).getFood(1), { status: 307, message: /redirects are not followed/ })
  })

  test('a 200 with a non-JSON body is an invalid_response error', async () => {
    const { fetch } = mockFetch(new Response('ok', { status: 200 }))
    await rejectsWith(client(fetch).getFood(1), { kind: 'invalid_response', status: 200 })
  })

  test('network failures become network_error', async () => {
    const { fetch } = mockFetch(new TypeError('fetch failed'))
    await rejectsWith(client(fetch).getFood(1), { kind: 'network_error', status: null, message: /fetch failed/ })
  })

  test('slow responses time out', async () => {
    const hang = (url, init) =>
      new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      })
    const { fetch } = mockFetch(hang)
    await rejectsWith(client(fetch, { timeoutMs: 20 }).getFood(1), { kind: 'timeout', message: /20 ms/ })
  })

  test('a caller AbortSignal cancels the request', async () => {
    const hang = (url, init) =>
      new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      })
    const { fetch } = mockFetch(hang)
    const controller = new AbortController()
    const pending = client(fetch).suggestFoods('chi', { signal: controller.signal })
    controller.abort()
    await rejectsWith(pending, { kind: 'aborted' })
  })
})
