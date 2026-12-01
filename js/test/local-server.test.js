import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { after, before, beforeEach, describe, test } from 'node:test'
import { CalorieApi, CalorieApiError } from '../index.js'

const hits = []

function sendJson(response, status, payload, headers = {}) {
  const body = JSON.stringify(payload)
  response.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), ...headers })
  response.end(body)
}

const server = createServer((request, response) => {
  hits.push(`${request.method} ${request.url}`)
  if (request.method === 'GET' && request.url === '/api/v1/foods/1') {
    sendJson(response, 200, { id: 1, name: 'Oats', nutrients: [], barcodes: [], seen_key: request.headers['x-api-key'] })
  } else if (request.method === 'GET' && request.url === '/api/v1/foods/2') {
    sendJson(response, 401, { detail: 'Invalid API key' })
  } else if (request.method === 'GET' && request.url === '/api/v1/foods/3') {
    response.writeHead(307, { Location: '/api/v1/foods/1', 'Content-Length': 0 })
    response.end()
  } else if (request.method === 'POST' && request.url === '/api/v1/calc/recipe') {
    let raw = ''
    request.on('data', (chunk) => {
      raw += chunk
    })
    request.on('end', () => {
      const received = JSON.parse(raw)
      const totals = { calories: 100, protein_g: 1, carbohydrates_g: 1, fat_g: 1, fiber_g: 0, sugars_g: 0 }
      sendJson(response, 200, {
        servings: received.servings ?? 1,
        total: totals,
        per_serving: totals,
        ingredients_resolved: received.ingredients.length,
        content_type: request.headers['content-type'],
      })
    })
  } else {
    sendJson(response, 404, { detail: 'Not Found' })
  }
})

let api

before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  api = new CalorieApi({ apiKey: 'local-key', baseUrl: `http://127.0.0.1:${server.address().port}`, timeoutMs: 5000 })
})

after(async () => {
  await new Promise((resolve) => server.close(resolve))
})

beforeEach(() => {
  hits.length = 0
})

describe('real fetch against a local stub server', () => {
  test('success sends the key header', async () => {
    const food = await api.getFood(1)
    assert.equal(food.name, 'Oats')
    assert.equal(food.seen_key, 'local-key')
  })

  test('HTTP errors over the wire', async () => {
    await assert.rejects(api.getFood(2), (error) => {
      assert.ok(error instanceof CalorieApiError)
      assert.equal(error.status, 401)
      assert.equal(error.message, 'Calorie API returned 401: Invalid API key')
      return true
    })
  })

  test('redirects are not followed', async () => {
    await assert.rejects(api.getFood(3), (error) => error instanceof CalorieApiError && error.status === 307)
    assert.deepEqual(hits, ['GET /api/v1/foods/3'])
  })

  test('recipe POST over the wire', async () => {
    const result = await api.calcRecipe(
      [
        { foodId: 1, grams: 100 },
        { foodId: 2, grams: 50.5 },
      ],
      { servings: 2 }
    )
    assert.equal(result.ingredients_resolved, 2)
    assert.equal(result.servings, 2)
    assert.equal(result.content_type, 'application/json')
  })
})
