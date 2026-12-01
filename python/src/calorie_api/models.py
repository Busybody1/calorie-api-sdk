from __future__ import annotations

from typing import List, Literal, Optional, TypedDict

Mode = Literal["direct", "rapidapi", "demo"]
Gender = Literal["male", "female"]
ActivityLevel = Literal[
    "sedentary",
    "lightly_active",
    "moderately_active",
    "very_active",
    "extra_active",
]
Goal = Literal["lose", "maintain", "gain"]
MatchMode = Literal["any", "all"]


class Ingredient(TypedDict):
    food_id: int
    grams: float


class NutrientItem(TypedDict):
    nutrient_id: int
    nutrient_name: str
    amount: float


class Portion(TypedDict):
    grams: float
    label: str


class MealMacros(TypedDict):
    protein: float
    carbs: float
    fat: float
    fiber: float
    sugar: float


class Meal(TypedDict):
    name: str
    calories: float
    servings: int
    macros: MealMacros


class _FoodSearchResultRequired(TypedDict):
    id: int
    name: str
    is_verified: bool
    match_type: Optional[str]
    search_score: Optional[float]
    description: Optional[str]
    serving_size: Optional[float]
    serving_unit: Optional[str]
    serving: Optional[str]
    brand_name: Optional[str]
    category_name: Optional[str]
    created_at: Optional[str]
    nutrients: List[NutrientItem]
    upc: Optional[str]
    calories_100g: float
    protein_100g: float
    carbs_100g: float
    fat_100g: float
    fiber_100g: float
    sugar_100g: float
    meal: Meal


class FoodSearchResult(_FoodSearchResultRequired, total=False):
    portion_nutrients: Optional[List[NutrientItem]]
    default_portion: Optional[Portion]
    portions_count: int
    match_rank: Optional[int]


class FoodSearchPage(TypedDict):
    data: List[FoodSearchResult]
    total: int
    skip: int
    limit: int


class FoodSuggestion(TypedDict):
    id: int
    name: str
    brand_name: Optional[str]


class BarcodeProduct(TypedDict):
    name: str
    brand: Optional[str]
    category: Optional[str]
    generic_name: Optional[str]
    quantity: Optional[str]
    ingredients: Optional[str]
    allergens: List[str]


class BarcodeServing(TypedDict):
    label: Optional[str]
    quantity: Optional[float]
    unit: Optional[str]


class BarcodeNutrition(TypedDict):
    energy_kcal: Optional[float]
    protein_g: Optional[float]
    carbohydrates_g: Optional[float]
    fat_g: Optional[float]
    fiber_g: Optional[float]
    sugars_g: Optional[float]
    saturated_fat_g: Optional[float]
    salt_g: Optional[float]
    sodium_g: Optional[float]
    added_sugars_g: Optional[float]


class BarcodeMicronutrient(TypedDict):
    name: str
    amount: float
    unit: str


class BarcodeLookupResult(TypedDict):
    barcode: str
    food_id: Optional[int]
    product: BarcodeProduct
    serving: BarcodeServing
    nutrition_per_100g: BarcodeNutrition
    nutrition_per_serving: Optional[BarcodeNutrition]
    micronutrients_per_100g: List[BarcodeMicronutrient]


class FoodNutrient(TypedDict):
    nutrient_id: int
    name: str
    unit: str
    amount: float


class FoodBarcode(TypedDict):
    barcode_value: str
    barcode_type: str


class _FoodDetailsRequired(TypedDict):
    id: int
    name: str
    nutrients: List[FoodNutrient]
    barcodes: List[FoodBarcode]


class FoodDetails(_FoodDetailsRequired, total=False):
    description: Optional[str]
    brand_id: Optional[int]
    category_id: Optional[int]
    brand_name: Optional[str]
    category_name: Optional[str]
    is_verified: bool
    serving_size: Optional[float]
    serving_unit: Optional[str]
    serving: Optional[str]
    calories_100g: float
    protein_100g: float
    carbs_100g: float
    fat_100g: float
    fiber_100g: float
    sugar_100g: float
    portions_count: int
    default_portion: Optional[Portion]
    verified_portions: List[Portion]
    suggested_serving: Optional[Portion]


class MacroTargets(TypedDict):
    calories: int
    protein_g: float
    carbohydrates_g: float
    fat_g: float


class MacroCalcResult(TypedDict):
    bmr: int
    tdee: int
    activity_multiplier: float
    daily_targets: MacroTargets
    formula: str


class PortionNutrition(TypedDict):
    calories: Optional[float]
    protein_g: Optional[float]
    carbohydrates_g: Optional[float]
    fat_g: Optional[float]
    fiber_g: Optional[float]
    sugars_g: Optional[float]
    saturated_fat_g: Optional[float]
    sodium_g: Optional[float]


class PortionCalcResult(TypedDict):
    food_id: int
    food_name: str
    requested_grams: float
    nutrition: PortionNutrition


class RecipeTotals(TypedDict):
    calories: float
    protein_g: float
    carbohydrates_g: float
    fat_g: float
    fiber_g: float
    sugars_g: float


class RecipeCalcResult(TypedDict):
    servings: int
    total: RecipeTotals
    per_serving: RecipeTotals
    ingredients_resolved: int

