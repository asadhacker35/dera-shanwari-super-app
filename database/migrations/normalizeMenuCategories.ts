import {
  MENU_PRIMARY_CATEGORIES,
  resolveMenuClassification,
  type MenuCategory,
  type MenuItem,
  type MenuPrimaryCategory,
} from '../../src/types';

export interface MenuItemCategoryPatch {
  itemId: string;
  itemName: string;
  existingCategoryName: string;
  pricePkr: number;
  primaryCategory: MenuPrimaryCategory;
  subcategory?: string;
  department: MenuItem['department'];
  categoryNeedsReview: boolean;
  classificationConfidence: number;
  reason: string;
  changed: boolean;
}

export interface CategoryDocPatch {
  categoryId: string;
  categoryName: string;
  primaryCategory: MenuPrimaryCategory;
  subcategory?: string;
  changed: boolean;
}

export interface MenuNormalizationPlan {
  totalItemsInspected: number;
  itemsToUpdate: MenuItemCategoryPatch[];
  uncertainReviewItems: MenuItemCategoryPatch[];
  categoriesToUpdate: CategoryDocPatch[];
  summaryByCategory: Record<MenuPrimaryCategory, number>;
  karahiCount: number;
}

/**
 * Repeatable, idempotent dry-run normalization planner.
 * Never duplicates menu items, never deletes dishes, and never modifies item prices.
 */
export function buildMenuCategoryNormalizationPlan(
  categories: MenuCategory[],
  items: MenuItem[],
): MenuNormalizationPlan {
  const summaryByCategory: Record<MenuPrimaryCategory, number> = {
    'Fast Food': 0,
    Tandoor: 0,
    'Bar Food': 0,
    BBQ: 0,
    'Pakistani Food': 0,
  };
  let karahiCount = 0;

  const categoriesToUpdate: CategoryDocPatch[] = categories.map((cat) => {
    const cls = resolveMenuClassification({
      name: cat.name,
      categoryName: cat.name,
      primaryCategory: cat.primaryCategory,
      subcategory: cat.subcategory,
    });
    const changed =
      cat.primaryCategory !== cls.primaryCategory ||
      (cls.subcategory || '') !== (cat.subcategory || '');
    return {
      categoryId: cat.id,
      categoryName: cat.name,
      primaryCategory: cls.primaryCategory,
      subcategory: cls.subcategory,
      changed,
    };
  });

  const itemPatches: MenuItemCategoryPatch[] = [];
  const uncertainReviewItems: MenuItemCategoryPatch[] = [];

  for (const item of items) {
    const cls = resolveMenuClassification({
      name: item.name,
      categoryName: item.categoryName,
      primaryCategory: item.primaryCategory,
      subcategory: item.subcategory,
      department: item.department,
      categoryNeedsReview: item.categoryNeedsReview,
    });

    summaryByCategory[cls.primaryCategory] += 1;
    if (cls.primaryCategory === 'Pakistani Food' && cls.subcategory === 'Karahi') {
      karahiCount += 1;
    }

    const changed =
      item.primaryCategory !== cls.primaryCategory ||
      (item.subcategory || '') !== (cls.subcategory || '') ||
      item.department !== cls.department ||
      Boolean(item.categoryNeedsReview) !== cls.needsReview;

    const patch: MenuItemCategoryPatch = {
      itemId: item.id,
      itemName: item.name,
      existingCategoryName: item.categoryName || '',
      pricePkr: item.pricePkr,
      primaryCategory: cls.primaryCategory,
      subcategory: cls.subcategory,
      department: cls.department,
      categoryNeedsReview: cls.needsReview,
      classificationConfidence: cls.confidence,
      reason: cls.reason,
      changed,
    };

    if (changed) {
      itemPatches.push(patch);
    }
    if (cls.needsReview || item.categoryNeedsReview) {
      uncertainReviewItems.push(patch);
    }
  }

  return {
    totalItemsInspected: items.length,
    itemsToUpdate: itemPatches,
    uncertainReviewItems,
    categoriesToUpdate: categoriesToUpdate.filter((c) => c.changed),
    summaryByCategory,
    karahiCount,
  };
}

export async function applyMenuCategoryNormalization(params: {
  plan: MenuNormalizationPlan;
  updateDocFn: (collectionName: string, docId: string, data: Record<string, unknown>) => Promise<void>;
}): Promise<{updatedCategories: number; updatedItems: number}> {
  const nowIso = new Date().toISOString();
  let updatedCategories = 0;
  let updatedItems = 0;

  for (const cat of params.plan.categoriesToUpdate) {
    await params.updateDocFn('menuCategories', cat.categoryId, {
      primaryCategory: cat.primaryCategory,
      ...(cat.subcategory ? {subcategory: cat.subcategory} : {}),
      updatedAt: nowIso,
    });
    updatedCategories += 1;
  }

  for (const item of params.plan.itemsToUpdate) {
    // Strictly update category classification fields ONLY — never touch pricePkr or duplicate docs
    await params.updateDocFn('menuItems', item.itemId, {
      primaryCategory: item.primaryCategory,
      ...(item.subcategory ? {subcategory: item.subcategory} : {}),
      department: item.department,
      categoryNeedsReview: item.categoryNeedsReview,
      classificationConfidence: item.classificationConfidence,
      updatedAt: nowIso,
    });
    updatedItems += 1;
  }

  return {updatedCategories, updatedItems};
}

export {MENU_PRIMARY_CATEGORIES};
