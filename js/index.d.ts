export declare const VERSION: string
export declare const DEFAULT_BASE_URL: string
export declare const DEFAULT_TIMEOUT_MS: number

export type ClientMode = 'direct' | 'rapidapi' | 'demo'
export type Gender = 'male' | 'female'
export type ActivityLevel = 'sedentary' | 'lightly_active' | 'moderately_active' | 'very_active' | 'extra_active'
export type Goal = 'lose' | 'maintain' | 'gain'
export type MatchMode = 'any' | 'all'
export type ErrorKind =
  | 'http_error'
  | 'timeout'
  | 'network_error'
  | 'aborted'
  | 'invalid_response'
  | 'invalid_argument'

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>

export interface CalorieApiOptions {
  apiKey?: string
  rapidapiKey?: string
  rapidapiHost?: string
  demo?: boolean
  baseUrl?: string
  timeoutMs?: number
  fetch?: FetchLike
}

export interface RequestOptions {
  signal?: AbortSignal
}

export interface SearchFoodsOptions extends RequestOptions {
  limit?: number
  skip?: number
  matchMode?: MatchMode
  verifiedOnly?: boolean
  brand?: string
  brandId?: number
  category?: string
  categoryId?: number
  nutrientId?: number
  minAmount?: number
  maxAmount?: number
  minCalories?: number
  maxCalories?: number
  minProtein?: number
  maxProtein?: number
  minCarbs?: number
  maxCarbs?: number
  minFat?: number
  maxFat?: number
}

export interface SuggestFoodsOptions extends RequestOptions {
  limit?: number
}

export interface MacroParams {
  age: number
  gender: Gender
  weightKg: number
  heightCm: number
  activity: ActivityLevel
  goal: Goal
}

export interface RecipeIngredient {
  foodId: number
  grams: number
}

export interface CalcRecipeOptions extends RequestOptions {
  servings?: number
}

export interface NutrientItem {
  nutrient_id: number
  nutrient_name: string
  amount: number
}

export interface Portion {
  grams: number
  label: string
}

export interface MealMacros {
  protein: number
  carbs: number
  fat: number
  fiber: number
  sugar: number
}

export interface Meal {
  name: string
  calories: number
  servings: number
  macros: MealMacros
}

export interface FoodSearchResult {
  id: number
  name: string
  is_verified: boolean
  match_type: string | null
  search_score: number | null
  description: string | null
  serving_size: number | null
  serving_unit: string | null
  serving: string | null
  brand_name: string | null
  category_name: string | null
  created_at: string | null
  nutrients: NutrientItem[]
  portion_nutrients?: NutrientItem[] | null
  default_portion?: Portion | null
  portions_count?: number
  upc: string | null
  calories_100g: number
  protein_100g: number
  carbs_100g: number
  fat_100g: number
  fiber_100g: number
  sugar_100g: number
  match_rank?: number | null
  meal: Meal
}

export interface FoodSearchPage {
  data: FoodSearchResult[]
  total: number
  skip: number
  limit: number
}

export interface FoodSuggestion {
  id: number
  name: string
  brand_name: string | null
}

export interface BarcodeProduct {
  name: string
  brand: string | null
  category: string | null
  generic_name: string | null
  quantity: string | null
  ingredients: string | null
  allergens: string[]
}

export interface BarcodeServing {
  label: string | null
  quantity: number | null
  unit: string | null
}

export interface BarcodeNutrition {
  energy_kcal: number | null
  protein_g: number | null
  carbohydrates_g: number | null
  fat_g: number | null
  fiber_g: number | null
  sugars_g: number | null
  saturated_fat_g: number | null
  salt_g: number | null
  sodium_g: number | null
  added_sugars_g: number | null
}

export interface BarcodeMicronutrient {
  name: string
  amount: number
  unit: string
}

export interface BarcodeLookupResult {
  barcode: string
  food_id: number | null
  product: BarcodeProduct
  serving: BarcodeServing
  nutrition_per_100g: BarcodeNutrition
  nutrition_per_serving: BarcodeNutrition | null
  micronutrients_per_100g: BarcodeMicronutrient[]
}

export interface FoodNutrient {
  nutrient_id: number
  name: string
  unit: string
  amount: number
}

export interface FoodBarcode {
  barcode_value: string
  barcode_type: string
}

export interface FoodDetails {
  id: number
  name: string
  description?: string | null
  brand_id?: number | null
  category_id?: number | null
  brand_name?: string | null
  category_name?: string | null
  is_verified?: boolean
  serving_size?: number | null
  serving_unit?: string | null
  serving?: string | null
  nutrients: FoodNutrient[]
  barcodes: FoodBarcode[]
  calories_100g?: number
  protein_100g?: number
  carbs_100g?: number
  fat_100g?: number
  fiber_100g?: number
  sugar_100g?: number
  portions_count?: number
  default_portion?: Portion | null
  verified_portions?: Portion[]
  suggested_serving?: Portion | null
  [field: string]: unknown
}

export interface MacroTargets {
  calories: number
  protein_g: number
  carbohydrates_g: number
  fat_g: number
}

export interface MacroCalcResult {
  bmr: number
  tdee: number
  activity_multiplier: number
  daily_targets: MacroTargets
  formula: string
}

export interface PortionNutrition {
  calories: number | null
  protein_g: number | null
  carbohydrates_g: number | null
  fat_g: number | null
  fiber_g: number | null
  sugars_g: number | null
  saturated_fat_g: number | null
  sodium_g: number | null
}

export interface PortionCalcResult {
  food_id: number
  food_name: string
  requested_grams: number
  nutrition: PortionNutrition
}

export interface RecipeTotals {
  calories: number
  protein_g: number
  carbohydrates_g: number
  fat_g: number
  fiber_g: number
  sugars_g: number
}

export interface RecipeCalcResult {
  servings: number
  total: RecipeTotals
  per_serving: RecipeTotals
  ingredients_resolved: number
}

export interface CalorieApiErrorInit {
  kind?: ErrorKind
  status?: number | null
  detail?: unknown
  retryAfter?: number | null
  cause?: unknown
}

export declare class CalorieApiError extends Error {
  constructor(message: string, init?: CalorieApiErrorInit)
  readonly name: 'CalorieApiError'
  readonly kind: ErrorKind
  readonly status: number | null
  readonly detail: unknown
  readonly retryAfter: number | null
}

export declare function normalizeRapidapiHost(host: string): string

export declare class CalorieApi {
  constructor(options?: CalorieApiOptions)
  readonly mode: ClientMode
  readonly baseUrl: string
  readonly timeoutMs: number
  searchFoods(query: string, options?: SearchFoodsOptions): Promise<FoodSearchPage>
  suggestFoods(query: string, options?: SuggestFoodsOptions): Promise<FoodSuggestion[]>
  lookupBarcode(barcode: string, options?: RequestOptions): Promise<BarcodeLookupResult>
  getFood(foodId: number, options?: RequestOptions): Promise<FoodDetails>
  calcMacros(params: MacroParams, options?: RequestOptions): Promise<MacroCalcResult>
  calcPortion(foodId: number, grams: number, options?: RequestOptions): Promise<PortionCalcResult>
  calcRecipe(ingredients: RecipeIngredient[], options?: CalcRecipeOptions): Promise<RecipeCalcResult>
}
