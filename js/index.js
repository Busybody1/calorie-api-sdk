export const VERSION = '0.1.0'
export const DEFAULT_BASE_URL = 'https://calorieapiadmin.com'
export const DEFAULT_TIMEOUT_MS = 30000

const API_PREFIX = '/api/v1'
const DEMO_PREFIX = '/api/v1/public'
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])
const RAPIDAPI_HOST_PATTERN = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+rapidapi\.com$/
const VALIDATION_LOCATIONS = new Set(['query', 'body', 'path', 'header'])

const SEARCH_PARAMS = {
  limit: 'limit',
  skip: 'skip',
  matchMode: 'match_mode',
  verifiedOnly: 'verified_only',
  brand: 'brand',
  brandId: 'brand_id',
  category: 'category',
  categoryId: 'category_id',
  nutrientId: 'nutrient_id',
  minAmount: 'min_amount',
  maxAmount: 'max_amount',
  minCalories: 'min_calories',
  maxCalories: 'max_calories',
  minProtein: 'min_protein',
  maxProtein: 'max_protein',
  minCarbs: 'min_carbs',
  maxCarbs: 'max_carbs',
  minFat: 'min_fat',
  maxFat: 'max_fat',
}

const MACRO_PARAMS = {
  age: 'age',
  gender: 'gender',
  weightKg: 'weight_kg',
  heightCm: 'height_cm',
  activity: 'activity',
  goal: 'goal',
}

export class CalorieApiError extends Error {
  constructor(message, { kind = 'http_error', status = null, detail = null, retryAfter = null, cause } = {}) {
    super(message, cause === undefined ? undefined : { cause })
    this.name = 'CalorieApiError'
    this.kind = kind
    this.status = status
    this.detail = detail
    this.retryAfter = retryAfter
  }
}

function invalidArgument(message) {
  return new CalorieApiError(message, { kind: 'invalid_argument' })
}

function cleanString(value) {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed || undefined
}

function envApiKey() {
  const env = globalThis.process?.env
  return env ? cleanString(env.CALORIE_API_KEY) : undefined
}

export function normalizeRapidapiHost(host) {
  let value = cleanString(host)?.toLowerCase()
  if (!value) {
    throw invalidArgument('rapidapiHost is required with rapidapiKey, for example your-api.p.rapidapi.com')
  }
  if (value.includes('://')) {
    try {
      value = new URL(value).hostname
    } catch {
      value = ''
    }
  } else {
    value = value.split('/')[0].split(':')[0]
  }
  if (!RAPIDAPI_HOST_PATTERN.test(value)) {
    throw invalidArgument('rapidapiHost must be a RapidAPI host such as your-api.p.rapidapi.com')
  }
  return value
}

function normalizeBaseUrl(raw) {
  let parsed
  try {
    parsed = new URL(String(raw))
  } catch {
    throw invalidArgument(`baseUrl is not a valid URL: ${raw}`)
  }
  const isLocal = LOCAL_HOSTS.has(parsed.hostname)
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal)) {
    throw invalidArgument('baseUrl must use https (http is allowed only for localhost)')
  }
  if (parsed.search || parsed.hash || parsed.username || parsed.password) {
    throw invalidArgument('baseUrl must not contain a query string, fragment or credentials')
  }
  const path = parsed.pathname.replace(/\/+$/, '')
  if (/\/api\/v1(\/public)?$/.test(path)) {
    throw invalidArgument('baseUrl is the API origin, for example https://calorieapiadmin.com, without /api/v1')
  }
  return `${parsed.origin}${path}`
}

function requireString(value, name) {
  if (typeof value !== 'string') throw invalidArgument(`${name} must be a string`)
  return value.trim()
}

function requirePositiveInteger(value, name) {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw invalidArgument(`${name} must be a positive integer`)
  }
  return value
}

function requireNumber(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw invalidArgument(`${name} must be a finite number`)
  }
  return value
}

function requireOptions(options, name) {
  if (options === undefined || options === null) return {}
  if (typeof options !== 'object' || Array.isArray(options)) {
    throw invalidArgument(`${name} must be an object`)
  }
  return options
}

function extractDetail(payload) {
  if (typeof payload === 'string') return payload
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null
  return payload.detail ?? payload.message ?? payload.error ?? null
}

function formatValidationItem(item) {
  if (typeof item === 'string') return item
  if (!item || typeof item !== 'object') return null
  const message = typeof item.msg === 'string' ? item.msg : typeof item.message === 'string' ? item.message : null
  if (!message) return JSON.stringify(item)
  const location = Array.isArray(item.loc)
    ? item.loc.filter((part, index) => !(index === 0 && VALIDATION_LOCATIONS.has(part))).join('.')
    : ''
  return location ? `${location}: ${message}` : message
}

function formatDetail(detail) {
  if (typeof detail === 'string') return detail.trim() || null
  if (Array.isArray(detail)) {
    const parts = detail.map(formatValidationItem).filter(Boolean)
    return parts.length ? parts.join('; ') : null
  }
  if (detail && typeof detail === 'object') {
    if (typeof detail.message === 'string') return detail.message
    if (typeof detail.msg === 'string') return detail.msg
    return JSON.stringify(detail)
  }
  return null
}

function parseRetryAfter(value) {
  if (typeof value !== 'string' || !value.trim()) return null
  const seconds = Number(value.trim())
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds)
  const date = Date.parse(value)
  if (Number.isNaN(date)) return null
  return Math.max(0, Math.ceil((date - Date.now()) / 1000))
}

function parseResponse(response, text) {
  const status = response.status
  if (response.type === 'opaqueredirect' || (status >= 300 && status < 400)) {
    throw new CalorieApiError(
      `Calorie API returned ${status || 'a redirect'}: redirects are not followed, check baseUrl`,
      { status: status || null }
    )
  }
  let payload
  let parsed = false
  if (text) {
    try {
      payload = JSON.parse(text)
      parsed = true
    } catch {
      parsed = false
    }
  }
  if (status >= 200 && status < 300) {
    if (!parsed) {
      throw new CalorieApiError(`Calorie API returned ${status} with a body that is not JSON`, {
        kind: 'invalid_response',
        status,
      })
    }
    return payload
  }
  const detail = parsed ? extractDetail(payload) : null
  const reason = formatDetail(detail) ?? (response.statusText || 'request failed')
  throw new CalorieApiError(`Calorie API returned ${status}: ${reason}`, {
    status,
    detail,
    retryAfter: parseRetryAfter(response.headers?.get?.('retry-after') ?? null),
  })
}

export class CalorieApi {
  #mode
  #baseUrl
  #prefix
  #headers
  #timeoutMs
  #fetch

  constructor(options = {}) {
    const config = requireOptions(options, 'options')
    const rapidapiKey = cleanString(config.rapidapiKey)
    const apiKey = cleanString(config.apiKey) ?? (rapidapiKey ? undefined : envApiKey())
    const headers = { Accept: 'application/json', 'User-Agent': `calorie-api-js/${VERSION}` }
    let defaultBaseUrl = DEFAULT_BASE_URL

    if (rapidapiKey) {
      const host = normalizeRapidapiHost(config.rapidapiHost)
      this.#mode = 'rapidapi'
      this.#prefix = API_PREFIX
      defaultBaseUrl = `https://${host}`
      headers['X-RapidAPI-Key'] = rapidapiKey
      headers['X-RapidAPI-Host'] = host
    } else if (apiKey) {
      this.#mode = 'direct'
      this.#prefix = API_PREFIX
      headers['X-API-Key'] = apiKey
    } else if (config.demo === true) {
      this.#mode = 'demo'
      this.#prefix = DEMO_PREFIX
    } else {
      throw invalidArgument(
        'Missing API key. Pass apiKey, set CALORIE_API_KEY, or pass demo: true to try the public demo. ' +
          'Get a free key at https://calorieapi.com/auth/register'
      )
    }

    const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS
    if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw invalidArgument('timeoutMs must be a positive number')
    }

    if (config.fetch !== undefined && typeof config.fetch !== 'function') {
      throw invalidArgument('fetch must be a function')
    }
    if (config.fetch === undefined && typeof globalThis.fetch !== 'function') {
      throw invalidArgument('fetch is not available. Use Node 18 or newer, or pass a fetch implementation')
    }

    this.#baseUrl = config.baseUrl === undefined ? defaultBaseUrl : normalizeBaseUrl(config.baseUrl)
    this.#headers = headers
    this.#timeoutMs = timeoutMs
    this.#fetch = config.fetch ?? ((url, init) => globalThis.fetch(url, init))
  }

  get mode() {
    return this.#mode
  }

  get baseUrl() {
    return this.#baseUrl
  }

  get timeoutMs() {
    return this.#timeoutMs
  }

  async searchFoods(query, options) {
    const q = requireString(query, 'query')
    const { signal, ...filters } = requireOptions(options, 'options')
    const params = { q }
    for (const [name, value] of Object.entries(filters)) {
      const apiName = SEARCH_PARAMS[name]
      if (!apiName) throw invalidArgument(`Unknown searchFoods option: ${name}`)
      params[apiName] = value
    }
    return this.#request('GET', '/search/foods', { query: params, signal })
  }

  async suggestFoods(query, options) {
    const q = requireString(query, 'query')
    if (!q) throw invalidArgument('query must not be empty')
    const { limit, signal } = requireOptions(options, 'options')
    return this.#request('GET', '/search/suggest', { query: { q, limit }, signal })
  }

  async lookupBarcode(barcode, options) {
    const digits = requireString(barcode, 'barcode').replace(/\D/g, '')
    if (!digits) throw invalidArgument('barcode must contain digits')
    const { signal } = requireOptions(options, 'options')
    return this.#request('GET', `/search/barcode/${digits}`, { signal })
  }

  async getFood(foodId, options) {
    requirePositiveInteger(foodId, 'foodId')
    const { signal } = requireOptions(options, 'options')
    return this.#request('GET', `/foods/${foodId}`, { signal })
  }

  async calcMacros(params, options) {
    const input = requireOptions(params, 'params')
    const query = {}
    for (const [name, apiName] of Object.entries(MACRO_PARAMS)) {
      if (input[name] === undefined || input[name] === null) throw invalidArgument(`${name} is required`)
      query[apiName] = input[name]
    }
    const { signal } = requireOptions(options, 'options')
    return this.#request('GET', '/calc/macros', { query, signal })
  }

  async calcPortion(foodId, grams, options) {
    requirePositiveInteger(foodId, 'foodId')
    requireNumber(grams, 'grams')
    const { signal } = requireOptions(options, 'options')
    return this.#request('GET', '/calc/portion', { query: { food_id: foodId, grams }, signal })
  }

  async calcRecipe(ingredients, options) {
    if (!Array.isArray(ingredients) || ingredients.length === 0) {
      throw invalidArgument('ingredients must be a non-empty array')
    }
    const body = {
      ingredients: ingredients.map((item, index) => {
        if (!item || typeof item !== 'object') throw invalidArgument(`ingredients[${index}] must be an object`)
        return {
          food_id: requirePositiveInteger(item.foodId, `ingredients[${index}].foodId`),
          grams: requireNumber(item.grams, `ingredients[${index}].grams`),
        }
      }),
    }
    const { servings, signal } = requireOptions(options, 'options')
    if (servings !== undefined) body.servings = requirePositiveInteger(servings, 'servings')
    return this.#request('POST', '/calc/recipe', { body, signal })
  }

  async #request(method, path, { query, body, signal } = {}) {
    const url = new URL(`${this.#baseUrl}${this.#prefix}${path}`)
    if (query) {
      for (const [name, value] of Object.entries(query)) {
        if (value !== undefined && value !== null) url.searchParams.set(name, String(value))
      }
    }
    const headers = { ...this.#headers }
    const init = { method, headers, redirect: 'manual' }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
      init.body = JSON.stringify(body)
    }

    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, this.#timeoutMs)
    const forwardAbort = () => controller.abort()
    if (signal) {
      if (signal.aborted) controller.abort()
      else signal.addEventListener('abort', forwardAbort, { once: true })
    }
    init.signal = controller.signal

    let response
    let text
    try {
      response = await this.#fetch(url.toString(), init)
      text = await response.text()
    } catch (error) {
      if (timedOut) {
        throw new CalorieApiError(`Calorie API did not respond within ${this.#timeoutMs} ms`, {
          kind: 'timeout',
          cause: error,
        })
      }
      if (signal?.aborted) {
        throw new CalorieApiError('Request was aborted', { kind: 'aborted', cause: error })
      }
      throw new CalorieApiError(`Could not reach Calorie API: ${error?.message ?? error}`, {
        kind: 'network_error',
        cause: error,
      })
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener?.('abort', forwardAbort)
    }
    return parseResponse(response, text)
  }
}
