import {
  MENU_PRIMARY_CATEGORIES,
  resolveMenuClassification,
  type MenuCategory,
  type MenuItem,
  type MenuPrimaryCategory,
} from '../types';

export interface UncertainCategoryReviewItem {
  itemId: string;
  itemName: string;
  legacyCategoryName: string;
  primaryCategory: MenuPrimaryCategory;
  subcategory?: string;
  confidence: number;
  reason: string;
}

export interface MenuCategoryNormalizationPlan {
  totalItemsInspected: number;
  totalCategoriesInspected: number;
  karahiCount: number;
  summaryByCategory: Record<MenuPrimaryCategory, number>;
  itemsToUpdate: Array<{id: string; patch: Record<string, unknown>}>;
  categoriesToUpdate: Array<{id: string; patch: Record<string, unknown>}>;
  uncertainReviewItems: UncertainCategoryReviewItem[];
}

export function buildMenuCategoryNormalizationPlan(
  categories: MenuCategory[],
  items: MenuItem[],
): MenuCategoryNormalizationPlan {
  const summaryByCategory: Record<MenuPrimaryCategory, number> = {
    'Fast Food': 0,
    Tandoor: 0,
    'Bar Food': 0,
    BBQ: 0,
    'Pakistani Food': 0,
  };
  const itemsToUpdate: Array<{id: string; patch: Record<string, unknown>}> = [];
  const categoriesToUpdate: Array<{id: string; patch: Record<string, unknown>}> = [];
  const uncertainReviewItems: UncertainCategoryReviewItem[] = [];
  let karahiCount = 0;

  for (const cat of categories || []) {
    const cls = resolveMenuClassification({name: cat.name, categoryName: cat.name});
    const nextPrimary = cls.primaryCategory;
    const nextDept = cls.department;
    const currentDept = (cat as MenuCategory & {department?: string}).department;
    if (cat.primaryCategory !== nextPrimary || currentDept !== nextDept) {
      categoriesToUpdate.push({
        id: cat.id,
        patch: {
          primaryCategory: nextPrimary,
          department: nextDept,
        },
      });
    }
  }

  for (const item of items || []) {
    const cls = resolveMenuClassification({
      name: item.name,
      categoryName: item.categoryName,
      primaryCategory: item.primaryCategory,
      subcategory: item.subcategory,
      department: item.department,
      categoryNeedsReview: item.categoryNeedsReview,
    });
    const primary = MENU_PRIMARY_CATEGORIES.includes(cls.primaryCategory)
      ? cls.primaryCategory
      : 'Pakistani Food';
    summaryByCategory[primary] = (summaryByCategory[primary] || 0) + 1;

    const nextSub = cls.subcategory || '';
    if (nextSub === 'Karahi') karahiCount += 1;

    if (cls.needsReview) {
      uncertainReviewItems.push({
        itemId: item.id,
        itemName: item.name,
        legacyCategoryName: item.categoryName || '',
        primaryCategory: primary,
        subcategory: nextSub || undefined,
        confidence: cls.confidence,
        reason: cls.reason || 'Ambiguous item name',
      });
    }

    const currentSub = item.subcategory || '';
    const needsItemPatch =
      item.primaryCategory !== primary ||
      currentSub !== nextSub ||
      item.department !== cls.department ||
      Boolean(item.categoryNeedsReview) !== Boolean(cls.needsReview);

    if (needsItemPatch) {
      // Never mutate pricePkr or duplicate documents
      itemsToUpdate.push({
        id: item.id,
        patch: {
          primaryCategory: primary,
          subcategory: nextSub,
          department: cls.department,
          categoryNeedsReview: Boolean(cls.needsReview),
          classificationConfidence: cls.confidence,
        },
      });
    }
  }

  return {
    totalItemsInspected: (items || []).length,
    totalCategoriesInspected: (categories || []).length,
    karahiCount,
    summaryByCategory,
    itemsToUpdate,
    categoriesToUpdate,
    uncertainReviewItems,
  };
}

export async function applyMenuCategoryNormalization(params: {
  plan: MenuCategoryNormalizationPlan;
  updateDocFn: (col: string, docId: string, data: Record<string, unknown>) => Promise<unknown>;
}): Promise<{updatedItems: number; updatedCategories: number}> {
  const {plan, updateDocFn} = params;
  let updatedCategories = 0;
  let updatedItems = 0;

  for (const catUpdate of plan.categoriesToUpdate) {
    await updateDocFn('menuCategories', catUpdate.id, catUpdate.patch);
    updatedCategories += 1;
  }

  for (const itemUpdate of plan.itemsToUpdate) {
    await updateDocFn('menuItems', itemUpdate.id, itemUpdate.patch);
    updatedItems += 1;
  }

  return {updatedItems, updatedCategories};
}
