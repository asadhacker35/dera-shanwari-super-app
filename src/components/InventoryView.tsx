import React, {useEffect, useMemo, useState} from 'react';
import {AlertTriangle, ChefHat, Download, FileText, Package, Play, Plus, Trash2} from 'lucide-react';
import {doc, onSnapshot, runTransaction} from 'firebase/firestore';
import {db} from '../firebase';
import {useAdminData} from '../context/AdminDataContext';
import {formatKarachiTime, formatPkr, getKarachiDateKey, sanitizeId} from '../lib/format';
import {exportCsvFile} from '../lib/reports';
import {
  areRecipeUnitsCompatible,
  buildDailyStockConsumptionReport,
  buildDailyStockPdfHtml,
  buildMenuItemRecipeOptions,
  planCancelledOrderRecipeReversal,
  planOrderRecipeDeduction,
  validateRecipeQty,
  type MenuRecipe,
  type RecipeIngredientLine,
  type RecipeUnit,
} from '../lib/inventoryRecipeEngine';
import type {InventoryItem, StockMovement} from '../types';

export const InventoryView: React.FC = () => {
  const {
    user,
    settings,
    menuItems,
    orders,
    inventoryItems,
    stockMovements,
    suppliers,
    safeSetDoc,
    safeUpdateDoc,
    safeDeleteDoc,
    pushToast,
  } = useAdminData();

  const [newName, setNewName] = useState('');
  const [newCat, setNewCat] = useState('Flour & Grains');
  const [newUnit, setNewUnit] = useState('kg');
  const [newStock, setNewStock] = useState('0');
  const [newThreshold, setNewThreshold] = useState('5');
  const [newCost, setNewCost] = useState('0');

  const [moveItemId, setMoveItemId] = useState('');
  const [moveType, setMoveType] = useState<StockMovement['type']>('purchase');
  const [moveQty, setMoveQty] = useState('');
  const [moveCost, setMoveCost] = useState('');
  const [moveNotes, setMoveNotes] = useState('');

  const [supName, setSupName] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supCat, setSupCat] = useState('');

  // Recipe / BOM state persisted in restaurantSettings/menuRecipes
  const [recipes, setRecipes] = useState<Record<string, MenuRecipe>>({});
  const [selectedMenuId, setSelectedMenuId] = useState('');
  const [recipeIngId, setRecipeIngId] = useState('');
  const [recipeIngQty, setRecipeIngQty] = useState('');
  const [recipeIngUnit, setRecipeIngUnit] = useState<RecipeUnit>('g');
  const [autoDeducting, setAutoDeducting] = useState(false);

  useEffect(() => {
    return onSnapshot(
      doc(db, 'restaurantSettings', 'menuRecipes'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as {recipes?: Record<string, MenuRecipe>};
          if (data.recipes && typeof data.recipes === 'object') {
            setRecipes(data.recipes);
          }
        }
      },
      () => {},
    );
  }, []);

  const menuRecipeOptions = useMemo(() => buildMenuItemRecipeOptions(menuItems), [menuItems]);
  const selectedRecipe = selectedMenuId ? recipes[selectedMenuId] || null : null;

  const lowStockItems = useMemo(
    () => inventoryItems.filter((i) => i.currentStock <= i.minThreshold && (i.minThreshold > 0 || i.currentStock < 0)),
    [inventoryItems],
  );

  const totalValuation = useMemo(
    () => inventoryItems.reduce((s, i) => s + Math.max(0, i.currentStock) * (i.costPerUnitPkr || 0), 0),
    [inventoryItems],
  );

  const persistRecipes = async (nextRecipes: Record<string, MenuRecipe>) => {
    const nowIso = new Date().toISOString();
    setRecipes(nextRecipes);
    await safeSetDoc('restaurantSettings', 'menuRecipes', {
      recipes: nextRecipes,
      updatedAt: nowIso,
      updatedBy: user?.email || 'admin',
    });
  };

  const handleAddRecipeIngredient = async (e: React.FormEvent) => {
    e.preventDefault();
    const menuOpt = menuRecipeOptions.find((m) => m.id === selectedMenuId);
    const inv = inventoryItems.find((i) => i.id === recipeIngId);
    const qty = Number(recipeIngQty);
    if (!menuOpt || !inv || !Number.isFinite(qty) || qty <= 0) {
      pushToast('warning', 'Select a menu item, ingredient, and positive quantity.');
      return;
    }
    const qtyError = validateRecipeQty(qty, recipeIngUnit);
    if (qtyError || !areRecipeUnitsCompatible(recipeIngUnit, inv.unit)) {
      pushToast('warning', qtyError || `${inv.name} is stocked in ${inv.unit}. Enter the recipe quantity in a matching unit.`);
      return;
    }
    const existing = recipes[menuOpt.id];
    const nextLine: RecipeIngredientLine = {
      inventoryItemId: inv.id,
      ingredientName: inv.name,
      qtyPerUnit: qty,
      unit: recipeIngUnit,
    };
    const filtered = (existing?.ingredients || []).filter((l) => l.inventoryItemId !== inv.id);
    const updatedRecipe: MenuRecipe = {
      menuItemId: menuOpt.id,
      menuItemName: menuOpt.name,
      ingredients: [...filtered, nextLine],
      updatedAt: new Date().toISOString(),
    };
    await persistRecipes({...recipes, [menuOpt.id]: updatedRecipe});
    setRecipeIngQty('');
    pushToast('success', `Saved ${inv.name} (${qty} ${recipeIngUnit}) in ${menuOpt.name} recipe.`);
  };

  const handleRemoveRecipeIngredient = async (menuId: string, inventoryItemId: string) => {
    const existing = recipes[menuId];
    if (!existing) return;
    const nextIngs = existing.ingredients.filter((l) => l.inventoryItemId !== inventoryItemId);
    const nextRecipes = {...recipes};
    if (nextIngs.length === 0) {
      delete nextRecipes[menuId];
    } else {
      nextRecipes[menuId] = {...existing, ingredients: nextIngs, updatedAt: new Date().toISOString()};
    }
    await persistRecipes(nextRecipes);
  };

  const handleAutoDeductTodayOrders = async () => {
    if (Object.keys(recipes).length === 0) {
      pushToast('warning', 'Configure at least one menu recipe below first.');
      return;
    }
    setAutoDeducting(true);
    try {
      const todayKey = getKarachiDateKey();
      let ordersDeducted = 0;
      let ordersReversed = 0;
      let ordersBlocked = 0;
      let linesWritten = 0;
      const nowIso = new Date().toISOString();
      const actorEmail = user?.email || 'admin';
      // Wahi plan aur wahi deterministic movement ID jo Admin AI automatic
      // minus istemal karta hai, aur poora order aik transaction mein:
      // stock aur movement saath save, race/fail par double minus nahi.
      const applyPlanTx = async (movements: StockMovement[]): Promise<boolean> => {
        let applied = false;
        await runTransaction(db, async (tx) => {
          const movementRefs = movements.map((m) => doc(db, 'stockMovements', m.id));
          const movementSnaps = await Promise.all(movementRefs.map((r) => tx.get(r)));
          if (movementSnaps.some((snap) => snap.exists())) return;
          const itemRefs = movements.map((m) => doc(db, 'inventoryItems', m.inventoryItemId));
          const itemSnaps = await Promise.all(itemRefs.map((r) => tx.get(r)));
          for (let i = 0; i < movements.length; i += 1) {
            if (!itemSnaps[i].exists()) {
              throw new Error('Inventory item missing, stock not changed.');
            }
            const current = Number((itemSnaps[i].data() as {currentStock?: number}).currentStock) || 0;
            tx.update(itemRefs[i], {
              currentStock: Number((current + movements[i].quantityDelta).toFixed(3)),
              updatedAt: nowIso,
            });
            tx.set(movementRefs[i], movements[i] as unknown as Record<string, unknown>);
          }
          applied = true;
        });
        return applied;
      };
      const localMovements: StockMovement[] = [...stockMovements];
      for (const ord of orders) {
        if (getKarachiDateKey(new Date(ord.createdAt)) !== todayKey) continue;
        const ordStatus = String(ord.status || '').toLowerCase();
        if (ordStatus === 'cancelled' || ordStatus === 'rejected') {
          const reversal = planCancelledOrderRecipeReversal({
            order: ord,
            inventoryItems,
            stockMovements: localMovements,
            actorEmail,
            nowIso,
          });
          if (reversal.status === 'reversed' && (await applyPlanTx(reversal.movements))) {
            localMovements.push(...reversal.movements);
            linesWritten += reversal.movements.length;
            ordersReversed += 1;
          }
          continue;
        }
        const plan = planOrderRecipeDeduction({
          order: ord,
          recipes,
          inventoryItems,
          stockMovements: localMovements,
          actorEmail,
          nowIso,
        });
        if (plan.status === 'blocked_incomplete') {
          ordersBlocked += 1;
          continue;
        }
        if (plan.status === 'deducted' && (await applyPlanTx(plan.movements))) {
          localMovements.push(...plan.movements);
          linesWritten += plan.movements.length;
          ordersDeducted += 1;
        }
      }
      if (ordersDeducted === 0 && ordersReversed === 0 && ordersBlocked === 0) {
        pushToast('info', 'All matching orders today are already deducted (no double-deduction).');
      } else {
        pushToast(
          ordersBlocked > 0 ? 'warning' : 'success',
          `Auto-deducted ${linesWritten} ingredient entries from ${ordersDeducted} order(s)` +
            (ordersReversed > 0 ? `, cancel reversal se ${ordersReversed} order ka stock wapas` : '') +
            (ordersBlocked > 0
              ? `. ${ordersBlocked} order ka minus roka gaya, recipe ingredient ya unit theek karo, partial minus nahi hua.`
              : '.'),
        );
      }
    } finally {
      setAutoDeducting(false);
    }
  };

  const handleOpenDailyStockPdf = () => {
    const todayKey = getKarachiDateKey();
    const report = buildDailyStockConsumptionReport({
      dateKey: todayKey,
      inventoryItems,
      stockMovements,
      orders,
    });
    const html = buildDailyStockPdfHtml(report, settings?.name || 'Dera Shanwari Restaurant');
    const blob = new Blob([html], {type: 'text/html;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.download = `dera-daily-stock-${todayKey}.html`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    pushToast('success', `Daily Stock & Consumption report ready for ${todayKey}. Open and tap Save as PDF / Print.`);
  };

  const handleAddIngredient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const id = `inv_${sanitizeId(newName)}_${Date.now().toString().slice(-4)}`;
    const nowIso = new Date().toISOString();
    const item: InventoryItem = {
      id,
      name: newName.trim(),
      category: newCat,
      unit: newUnit,
      currentStock: Number(newStock) || 0,
      minThreshold: Number(newThreshold) || 0,
      costPerUnitPkr: Number(newCost) || 0,
      updatedAt: nowIso,
    };
    await safeSetDoc('inventoryItems', id, item as unknown as Record<string, unknown>);
    if (item.currentStock !== 0) {
      await safeSetDoc('stockMovements', `mov_${Date.now()}`, {
        inventoryItemId: id,
        itemName: item.name,
        type: 'opening',
        quantityDelta: item.currentStock,
        unitCostPkr: item.costPerUnitPkr,
        notes: 'Opening stock entry',
        actorEmail: user?.email || 'admin',
        createdAt: nowIso,
      });
    }
    setNewName('');
    setNewStock('0');
    pushToast('success', `Added ${item.name} to inventory.`);
  };

  const handleRecordMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    const item = inventoryItems.find((i) => i.id === moveItemId);
    const qtyVal = Number(moveQty);
    if (!item || !Number.isFinite(qtyVal) || qtyVal <= 0) {
      pushToast('warning', 'Select an ingredient and positive quantity.');
      return;
    }
    const isOutgoing = moveType === 'consumption' || moveType === 'wastage';
    const delta = isOutgoing ? -Math.abs(qtyVal) : Math.abs(qtyVal);
    const nextStock = Number((item.currentStock + delta).toFixed(3));
    const unitCost = moveCost ? Number(moveCost) : item.costPerUnitPkr;
    const nowIso = new Date().toISOString();

    await safeUpdateDoc('inventoryItems', item.id, {
      currentStock: nextStock,
      costPerUnitPkr: unitCost,
      updatedAt: nowIso,
    });
    await safeSetDoc('stockMovements', `mov_${Date.now()}`, {
      inventoryItemId: item.id,
      itemName: item.name,
      type: moveType,
      quantityDelta: delta,
      unitCostPkr: unitCost,
      notes: moveNotes.trim() || undefined,
      actorEmail: user?.email || 'admin',
      createdAt: nowIso,
    });

    setMoveQty('');
    setMoveNotes('');
    pushToast('success', `Updated ${item.name} stock (${delta > 0 ? `+${delta}` : delta} ${item.unit}).`);
  };

  const handleAddSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supName.trim()) return;
    const id = `sup_${sanitizeId(supName)}_${Date.now().toString().slice(-4)}`;
    await safeSetDoc('suppliers', id, {
      id,
      name: supName.trim(),
      phone: supPhone.trim(),
      category: supCat.trim(),
    });
    setSupName('');
    setSupPhone('');
    setSupCat('');
    pushToast('success', 'Supplier saved.');
  };

  return (
    <div className="space-y-4">
      {/* Compact Summary KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4">
          <div className="text-xs font-medium text-[#667085] dark:text-slate-400">Tracked Ingredients</div>
          <div className="text-2xl font-bold text-[#172033] dark:text-white tabular-nums mt-0.5">
            {inventoryItems.length}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4">
          <div className="text-xs font-medium text-[#667085] dark:text-slate-400">Low Stock Alerts</div>
          <div className="text-2xl font-bold text-[#DC2626] dark:text-rose-400 tabular-nums mt-0.5">
            {lowStockItems.length}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4">
          <div className="text-xs font-medium text-[#667085] dark:text-slate-400">Stock Valuation (Cost)</div>
          <div className="text-2xl font-bold font-mono text-[#2563EB] dark:text-blue-400 tabular-nums mt-0.5">
            {formatPkr(totalValuation)}
          </div>
        </div>
      </div>

      {/* Quick Actions: Auto-Deduct Today's Orders & Evening Daily Stock PDF Report */}
      <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="text-sm font-bold text-[#172033] dark:text-white flex items-center gap-2">
            <ChefHat className="w-4 h-4 text-[#2563EB]" />
            <span>Recipe Auto-Deduction &amp; Daily Stock Report</span>
          </div>
          <p className="text-xs text-[#667085] dark:text-slate-400">
            {Object.keys(recipes).length} menu recipe(s) configured. Each order is deducted only once (never doubled).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={autoDeducting}
            data-testid="inventory-auto-deduct-btn"
            onClick={() => void handleAutoDeductTodayOrders()}
            className="h-9 px-3.5 rounded-lg bg-[#2563EB] hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{autoDeducting ? 'Deducting...' : "Auto-Deduct Today's Orders"}</span>
          </button>
          <button
            type="button"
            data-testid="inventory-daily-pdf-btn"
            onClick={handleOpenDailyStockPdf}
            className="h-9 px-3.5 rounded-lg bg-[#16A34A] hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Daily Stock PDF Report</span>
          </button>
        </div>
      </div>

      {/* Menu Item Recipe / BOM Builder */}
      <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[#172033] dark:text-white flex items-center gap-2">
            <ChefHat className="w-4 h-4 text-[#2563EB]" />
            <span>Menu Item Recipe (BOM) Builder</span>
          </h3>
          <span className="text-[11px] text-[#667085] dark:text-slate-400">
            Map exact grams / ml / pcs used per serving
          </span>
        </div>

        <form onSubmit={handleAddRecipeIngredient} className="grid grid-cols-1 sm:grid-cols-12 gap-2 text-xs">
          <select
            value={selectedMenuId}
            onChange={(e) => setSelectedMenuId(e.target.value)}
            className="sm:col-span-4 h-9 px-2.5 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
            required
          >
            <option value="">Select menu item...</option>
            {menuRecipeOptions.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} {recipes[m.id] ? `(${recipes[m.id].ingredients.length} ing.)` : ''}
              </option>
            ))}
          </select>
          <select
            value={recipeIngId}
            onChange={(e) => setRecipeIngId(e.target.value)}
            className="sm:col-span-3 h-9 px-2.5 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
            required
          >
            <option value="">Select ingredient...</option>
            {inventoryItems.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name} ({i.unit})
              </option>
            ))}
          </select>
          <input
            type="number"
            step="0.01"
            min="0.01"
            value={recipeIngQty}
            onChange={(e) => setRecipeIngQty(e.target.value)}
            placeholder="Qty / item"
            className="sm:col-span-2 h-9 px-2.5 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
            required
          />
          <select
            value={recipeIngUnit}
            onChange={(e) => setRecipeIngUnit(e.target.value as RecipeUnit)}
            className="sm:col-span-1 h-9 px-2 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
          >
            <option value="g">g</option>
            <option value="kg">kg</option>
            <option value="ml">ml</option>
            <option value="ltr">ltr</option>
            <option value="pcs">pcs</option>
            <option value="pack">pack</option>
          </select>
          <button
            type="submit"
            className="sm:col-span-2 h-9 px-3 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add</span>
          </button>
        </form>

        {selectedRecipe ? (
          <div className="rounded-lg border border-[#E5E7EB] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-950/60 p-3 space-y-2 text-xs">
            <div className="font-bold text-[#172033] dark:text-white">
              Recipe for {selectedRecipe.menuItemName}
            </div>
            <div className="divide-y divide-[#E5E7EB] dark:divide-slate-800">
              {selectedRecipe.ingredients.map((line) => (
                <div key={line.inventoryItemId} className="py-1.5 flex items-center justify-between gap-2">
                  <span className="text-[#172033] dark:text-slate-200 font-medium">{line.ingredientName}</span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-[#2563EB] dark:text-blue-300">
                      {line.qtyPerUnit} {line.unit}
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove ${line.ingredientName} from recipe`}
                      onClick={() => void handleRemoveRecipeIngredient(selectedRecipe.menuItemId, line.inventoryItemId)}
                      className="p-1 text-[#667085] hover:text-[#DC2626] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : Object.keys(recipes).length > 0 ? (
          <div className="flex flex-wrap gap-1.5 text-[11px]">
            {Object.values(recipes).map((r) => (
              <button
                key={r.menuItemId}
                type="button"
                onClick={() => setSelectedMenuId(r.menuItemId)}
                className="px-2.5 py-1 rounded-md border border-[#E5E7EB] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800 text-[#172033] dark:text-slate-200 font-medium hover:border-[#2563EB] cursor-pointer"
              >
                {r.menuItemName} ({r.ingredients.length})
              </button>
            ))}
          </div>
        ) : (
          <p className="text-xs text-[#667085] dark:text-slate-400">
            Example: Select &ldquo;Chicken Pizza&rdquo;, add 150 g Chicken, 120 g Cheese, 200 g Maida.
          </p>
        )}
      </div>

      {/* Forms: Add Ingredient & Record Daily Stock Movement */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <form
          onSubmit={handleAddIngredient}
          className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-3"
        >
          <h3 className="text-sm font-bold text-[#172033] dark:text-white flex items-center gap-2">
            <Package className="w-4 h-4 text-[#2563EB]" />
            <span>Add Ingredient / Raw Material</span>
          </h3>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Item (e.g., Maida, Aata, Cooking Oil)"
              className="col-span-2 h-9 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
              required
            />
            <select
              value={newCat}
              onChange={(e) => setNewCat(e.target.value)}
              className="h-9 px-2.5 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
            >
              <option>Flour &amp; Grains</option>
              <option>Meat &amp; Poultry</option>
              <option>Vegetables &amp; Potatoes</option>
              <option>Oil &amp; Ghee</option>
              <option>Spices &amp; Dairy</option>
              <option>Drinks &amp; Packaging</option>
            </select>
            <select
              value={newUnit}
              onChange={(e) => setNewUnit(e.target.value)}
              className="h-9 px-2.5 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
            >
              <option value="kg">kg</option>
              <option value="g">g</option>
              <option value="ltr">ltr</option>
              <option value="pcs">pcs</option>
              <option value="pack">pack</option>
            </select>
            <input
              type="number"
              step="0.01"
              value={newStock}
              onChange={(e) => setNewStock(e.target.value)}
              placeholder="Opening Stock"
              className="h-9 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
            />
            <input
              type="number"
              step="0.01"
              value={newThreshold}
              onChange={(e) => setNewThreshold(e.target.value)}
              placeholder="Low-stock threshold"
              className="h-9 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
            />
            <input
              type="number"
              value={newCost}
              onChange={(e) => setNewCost(e.target.value)}
              placeholder="Unit Cost (PKR)"
              className="col-span-2 h-9 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
            />
          </div>
          <button
            type="submit"
            className="w-full h-9 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer transition"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Stock Item</span>
          </button>
        </form>

        <form
          onSubmit={handleRecordMovement}
          className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-3"
        >
          <h3 className="text-sm font-bold text-[#172033] dark:text-white">
            Daily Stock Movement (Purchase / Usage / Wastage)
          </h3>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <select
              value={moveItemId}
              onChange={(e) => setMoveItemId(e.target.value)}
              className="col-span-2 h-9 px-2.5 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
              required
            >
              <option value="">Select ingredient...</option>
              {inventoryItems.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} ({i.currentStock} {i.unit})
                </option>
              ))}
            </select>
            <select
              value={moveType}
              onChange={(e) => setMoveType(e.target.value as StockMovement['type'])}
              className="h-9 px-2.5 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
            >
              <option value="purchase">Incoming Purchase (+)</option>
              <option value="consumption">Kitchen Usage (-)</option>
              <option value="wastage">Wastage / Spoilage (-)</option>
              <option value="adjustment">Adjustment (+)</option>
            </select>
            <input
              type="number"
              step="0.01"
              value={moveQty}
              onChange={(e) => setMoveQty(e.target.value)}
              placeholder="Quantity"
              className="h-9 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
              required
            />
            <input
              type="number"
              value={moveCost}
              onChange={(e) => setMoveCost(e.target.value)}
              placeholder="Unit cost PKR (optional)"
              className="h-9 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
            />
            <input
              type="text"
              value={moveNotes}
              onChange={(e) => setMoveNotes(e.target.value)}
              placeholder="Supplier / note"
              className="h-9 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
            />
          </div>
          <button
            type="submit"
            className="w-full h-9 rounded-lg bg-[#16A34A] hover:bg-emerald-700 text-white font-semibold text-xs cursor-pointer transition"
          >
            Record Stock Movement
          </button>
        </form>
      </div>

      {/* Inventory Table */}
      <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
        <div className="px-4 py-3 border-b border-[#E5E7EB] dark:border-slate-800 flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#172033] dark:text-white">Current Stock Levels</h3>
          <button
            type="button"
            onClick={() =>
              exportCsvFile(
                'dera-shanwari-inventory.csv',
                ['Item', 'Category', 'CurrentStock', 'Unit', 'MinThreshold', 'UnitCostPKR'],
                inventoryItems.map((i) => [
                  i.name,
                  i.category,
                  i.currentStock,
                  i.unit,
                  i.minThreshold,
                  i.costPerUnitPkr,
                ]),
              )
            }
            className="h-8 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 hover:bg-slate-100 text-xs font-semibold text-[#2563EB] dark:text-blue-300 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
        </div>
        {inventoryItems.length === 0 ? (
          <div className="py-10 text-center text-xs text-[#667085] dark:text-slate-400">
            No raw material inventory added yet. Add ingredients like Flour, Meat, Oil, Potatoes, or Drinks above.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-[11px] font-semibold uppercase tracking-wider text-[#667085] dark:text-slate-400 border-b border-[#E5E7EB] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-800/60">
                  <th className="py-2.5 px-4">Item</th>
                  <th className="py-2.5 px-4">Category</th>
                  <th className="py-2.5 px-4 text-right">Stock</th>
                  <th className="py-2.5 px-4 text-right">Min Alert</th>
                  <th className="py-2.5 px-4 text-right">Unit Cost</th>
                  <th className="py-2.5 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB] dark:divide-slate-800">
                {inventoryItems.map((item) => {
                  const low = item.currentStock <= item.minThreshold;
                  return (
                    <tr key={item.id} className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-4 font-semibold text-[#172033] dark:text-white flex items-center gap-2">
                        {low && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-50 dark:bg-rose-500/20 text-[#DC2626] dark:text-rose-300 text-[10px] font-bold">
                            <AlertTriangle className="w-3 h-3" />
                            Low
                          </span>
                        )}
                        <span>{item.name}</span>
                      </td>
                      <td className="py-2.5 px-4 text-[#667085] dark:text-slate-300">{item.category}</td>
                      <td
                        className={`py-2.5 px-4 text-right font-mono tabular-nums font-bold ${
                          low ? 'text-[#DC2626] dark:text-rose-400' : 'text-[#16A34A] dark:text-emerald-400'
                        }`}
                      >
                        {item.currentStock} {item.unit}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#667085] dark:text-slate-400">
                        {item.minThreshold} {item.unit}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#172033] dark:text-slate-200">
                        {formatPkr(item.costPerUnitPkr)}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => safeDeleteDoc('inventoryItems', item.id)}
                          className="p-1.5 rounded-md text-[#667085] hover:text-[#DC2626] hover:bg-red-50 dark:hover:bg-rose-500/15 cursor-pointer"
                          title="Delete stock item"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Suppliers & Recent Movements */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-3">
          <h3 className="text-sm font-bold text-[#172033] dark:text-white">Suppliers ({suppliers.length})</h3>
          <form onSubmit={handleAddSupplier} className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
            <input
              type="text"
              value={supName}
              onChange={(e) => setSupName(e.target.value)}
              placeholder="Supplier name"
              className="h-9 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
              required
            />
            <input
              type="text"
              value={supPhone}
              onChange={(e) => setSupPhone(e.target.value)}
              placeholder="Phone"
              className="h-9 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
            />
            <button
              type="submit"
              className="h-9 px-3 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white font-semibold cursor-pointer transition"
            >
              Add Supplier
            </button>
          </form>
          <div className="divide-y divide-[#E5E7EB] dark:divide-slate-800 text-xs">
            {suppliers.map((s) => (
              <div key={s.id} className="flex justify-between py-2">
                <span className="text-[#172033] dark:text-white font-medium">{s.name}</span>
                <span className="text-[#667085] dark:text-slate-400 font-mono">{s.phone || '—'}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-3">
          <h3 className="text-sm font-bold text-[#172033] dark:text-white">Recent Stock Movements</h3>
          <div className="divide-y divide-[#E5E7EB] dark:divide-slate-800 max-h-56 overflow-y-auto text-xs">
            {stockMovements.slice(0, 15).map((m) => (
              <div key={m.id} className="flex justify-between py-2">
                <div>
                  <span className="text-[#172033] dark:text-white font-medium">{m.itemName}</span>{' '}
                  <span className="text-[#667085] dark:text-slate-400">({m.type})</span>
                  {m.notes && <div className="text-[11px] text-[#667085] dark:text-slate-500">{m.notes}</div>}
                </div>
                <div className="text-right font-mono tabular-nums">
                  <div className={m.quantityDelta >= 0 ? 'text-[#16A34A] font-semibold' : 'text-[#DC2626] font-semibold'}>
                    {m.quantityDelta >= 0 ? `+${m.quantityDelta}` : m.quantityDelta}
                  </div>
                  <div className="text-[10px] text-[#667085] dark:text-slate-500">{formatKarachiTime(m.createdAt)}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
