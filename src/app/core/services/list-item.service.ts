import { Injectable } from '@angular/core';
import { v4 as uuidv4 } from 'uuid';
import { StorageService, STORAGE_KEYS } from './storage.service';
import { ListItem } from '../models/list-item.model';
import { Product } from '../models/product.model';
import { Category } from '../models/category.model';
import { PricingEngineService } from './pricing-engine.service';
import { ListService } from './list.service';

@Injectable({
  providedIn: 'root',
})
export class ListItemService {
  private _itemsCache: ListItem[] | null = null;

  constructor(
    private storage: StorageService,
    private pricingEngine: PricingEngineService,
    private listService: ListService
  ) {}

  /**
   * Retorna os itens de uma lista específica, agrupados e enriquecidos com comparação de referência
   */
  async getByListId(listId: string): Promise<ListItem[]> {
    const [rawItems, products, categories, rawLists] = await Promise.all([
      this.getRawItems(),
      (this.storage.get<Product[]>(STORAGE_KEYS.PRODUCTS)) || [],
      (this.storage.get<Category[]>(STORAGE_KEYS.CATEGORIES)) || [],
      (this.storage.get<any[]>(STORAGE_KEYS.LISTS)) || [],
    ]);

    const productMap = new Map<string, Product>();
    (products || []).forEach((p) => productMap.set(p.id, p));

    const categoryMap = new Map<string, Category>();
    (categories || []).forEach((c) => categoryMap.set(c.id, c));

    // Indexa itens da lista de referência em memória para busca O(1)
    const refList = (rawLists || []).find((l) => l.is_reference_price === 1);
    const refItemsByProduct = new Map<string, ListItem[]>();
    if (refList) {
      for (const item of rawItems) {
        if (item.list_id === refList.id && (item.total_price || 0) > 0) {
          if (!refItemsByProduct.has(item.product_id)) {
            refItemsByProduct.set(item.product_id, []);
          }
          refItemsByProduct.get(item.product_id)!.push(item);
        }
      }
    }

    const listItems = rawItems.filter((i) => i.list_id === listId);

    // Enriquecer com dados do produto e comparativo de preço da referência em memória (0 leituras assíncronas)
    const enrichedItems: ListItem[] = [];
    for (const item of listItems) {
      const prod = productMap.get(item.product_id);
      const cat = prod?.category_id ? categoryMap.get(prod.category_id) : undefined;

      let refPrice: { price_per_secondary_unit: number; brand: string } | null = null;
      const refMatches = refItemsByProduct.get(item.product_id);
      if (refMatches && refMatches.length > 0) {
        const cleanBrand = (item.brand || '').trim().toLowerCase();
        const sorted = [...refMatches].sort((a, b) => {
          const aBrandMatch = (a.brand || '').trim().toLowerCase() === cleanBrand ? 0 : 1;
          const bBrandMatch = (b.brand || '').trim().toLowerCase() === cleanBrand ? 0 : 1;
          if (aBrandMatch !== bBrandMatch) {
            return aBrandMatch - bBrandMatch;
          }
          return (b.created_at || '').localeCompare(a.created_at || '');
        });
        refPrice = {
          price_per_secondary_unit: sorted[0].price_per_secondary_unit,
          brand: sorted[0].brand || '',
        };
      }

      let priceStatus: ListItem['price_status'] = 'no_reference';
      let diffPercent: number | undefined;

      if (refPrice && item.price_per_secondary_unit > 0) {
        const comp = this.pricingEngine.comparePrices(
          item.price_per_secondary_unit,
          refPrice.price_per_secondary_unit
        );
        priceStatus = comp.status;
        diffPercent = comp.percentDifference;
      }

      enrichedItems.push({
        ...item,
        product_name: prod?.name || 'Produto Desconhecido',
        category_id: cat ? prod?.category_id : null,
        category_name: cat?.name || 'OUTROS',
        category_order_index: cat ? cat.order_index : 999,
        reference_price_per_secondary_unit: refPrice?.price_per_secondary_unit,
        reference_brand: refPrice?.brand,
        price_difference_percent: diffPercent,
        price_status: priceStatus,
      });
    }

    // Ordenação canônica: Corredor (order_index) ASC -> Categoria ASC -> Pendentes primeiro (is_checked ASC) -> Nome ASC -> Marca ASC
    return enrichedItems.sort((a, b) => {
      const orderA = a.category_order_index ?? 999;
      const orderB = b.category_order_index ?? 999;
      if (orderA !== orderB) {
        return orderA - orderB;
      }

      const catComp = (a.category_name || '').localeCompare(b.category_name || '');
      if (catComp !== 0) {
        return catComp;
      }

      if (a.is_checked !== b.is_checked) {
        return a.is_checked - b.is_checked;
      }

      const nameComp = (a.product_name || '').localeCompare(b.product_name || '');
      if (nameComp !== 0) {
        return nameComp;
      }

      return (a.brand || '').localeCompare(b.brand || '');
    });
  }

  /**
   * Adiciona um item a uma lista
   */
  async create(item: Omit<ListItem, 'id' | 'created_at'>): Promise<ListItem> {
    const rawItems = await this.getRawItems();

    const newItem: ListItem = {
      ...item,
      id: uuidv4(),
      brand: (item.brand || '').trim(),
      created_at: new Date().toISOString(),
    };

    rawItems.push(newItem);
    await this.storage.set(STORAGE_KEYS.LIST_ITEMS, rawItems);

    return newItem;
  }

  /**
   * Adiciona múltiplos itens a uma lista de forma atômica
   */
  async createBatch(items: Omit<ListItem, 'id' | 'created_at'>[]): Promise<ListItem[]> {
    const rawItems = await this.getRawItems();
    const created: ListItem[] = [];

    for (const item of items) {
      const newItem: ListItem = {
        ...item,
        id: uuidv4(),
        brand: (item.brand || '').trim(),
        created_at: new Date().toISOString(),
      };
      created.push(newItem);
      rawItems.push(newItem);
    }

    this._itemsCache = rawItems;
    await this.storage.set(STORAGE_KEYS.LIST_ITEMS, rawItems);
    return created;
  }

  /**
   * Identifica itens presentes na lista de origem que estão ausentes na lista de destino
   * Compara tanto por ID do produto quanto pelo nome canônico do produto
   */
  async getMissingItemsBetweenLists(
    sourceListId: string,
    targetListId: string
  ): Promise<ListItem[]> {
    const [sourceItems, targetItems] = await Promise.all([
      this.getByListId(sourceListId),
      this.getByListId(targetListId),
    ]);

    const targetProductIds = new Set(targetItems.map((i) => i.product_id));
    const targetProductNames = new Set(
      targetItems.map((i) => (i.product_name || '').trim().toUpperCase())
    );

    return sourceItems.filter((item) => {
      const hasId = targetProductIds.has(item.product_id);
      const cleanName = (item.product_name || '').trim().toUpperCase();
      const hasName = cleanName.length > 0 && targetProductNames.has(cleanName);
      return !hasId && !hasName;
    });
  }

  /**
   * Atualiza dados de um item
   */
  async update(item: ListItem): Promise<void> {
    const rawItems = await this.getRawItems();
    const index = rawItems.findIndex((i) => i.id === item.id);

    if (index !== -1) {
      rawItems[index] = {
        ...rawItems[index],
        brand: (item.brand || '').trim(),
        purchase_quantity: item.purchase_quantity,
        unit_primary: item.unit_primary,
        conversion_type: item.conversion_type,
        conversion_factor: item.conversion_factor,
        unit_secondary: item.unit_secondary,
        unit_price_primary: item.unit_price_primary,
        price_per_secondary_unit: item.price_per_secondary_unit,
        total_price: item.total_price,
        is_checked: item.is_checked,
      };
      await this.storage.set(STORAGE_KEYS.LIST_ITEMS, rawItems);
    }
  }

  /**
   * Alterna estado de comprado no carrinho de forma atômica e síncrona em memória
   */
  async toggleChecked(id: string, isChecked: boolean): Promise<void> {
    const rawItems = await this.getRawItems();
    const item = rawItems.find((i) => i.id === id);

    if (item) {
      item.is_checked = isChecked ? 1 : 0;
      await this.storage.set(STORAGE_KEYS.LIST_ITEMS, rawItems);
    }
  }

  /**
   * Exclui um item da lista
   */
  async delete(id: string): Promise<void> {
    const rawItems = await this.getRawItems();
    this._itemsCache = rawItems.filter((i) => i.id !== id);
    await this.storage.set(STORAGE_KEYS.LIST_ITEMS, this._itemsCache);
  }

  /**
   * Exclui múltiplos itens de listas de forma atômica
   */
  async deleteBatch(ids: string[]): Promise<void> {
    const rawItems = await this.getRawItems();
    const idSet = new Set(ids);
    this._itemsCache = rawItems.filter((i) => !idSet.has(i.id));
    await this.storage.set(STORAGE_KEYS.LIST_ITEMS, this._itemsCache);
  }

  /**
   * Desmarca todos os itens do carrinho de uma lista
   */
  async clearCart(listId: string): Promise<void> {
    const rawItems = await this.getRawItems();
    for (const item of rawItems) {
      if (item.list_id === listId) {
        item.is_checked = 0;
      }
    }
    await this.storage.set(STORAGE_KEYS.LIST_ITEMS, rawItems);
  }

  /**
   * Retorna os totais computados de uma lista
   */
  async getListTotals(
    listId: string
  ): Promise<{ cart: number; pending: number; total: number }> {
    const rawItems = await this.getRawItems();
    const items = rawItems.filter((i) => i.list_id === listId);

    const totalCart = items
      .filter((i) => i.is_checked === 1)
      .reduce((sum, i) => sum + (i.total_price || 0), 0);
    const totalPending = items
      .filter((i) => i.is_checked === 0)
      .reduce((sum, i) => sum + (i.total_price || 0), 0);
    const total = items.reduce((sum, i) => sum + (i.total_price || 0), 0);

    return {
      cart: Math.round((totalCart + Number.EPSILON) * 100) / 100,
      pending: Math.round((totalPending + Number.EPSILON) * 100) / 100,
      total: Math.round((total + Number.EPSILON) * 100) / 100,
    };
  }

  private async getRawItems(): Promise<ListItem[]> {
    if (!this._itemsCache) {
      this._itemsCache = (await this.storage.get<ListItem[]>(STORAGE_KEYS.LIST_ITEMS)) || [];
    }
    return this._itemsCache;
  }

  /**
   * Invalida o cache local para forçar recarga fresca do storage quando necessário
   */
  invalidateCache(): void {
    this._itemsCache = null;
  }
}
