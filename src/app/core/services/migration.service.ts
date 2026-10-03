import { Injectable } from '@angular/core';
import { CategoryService } from './category.service';
import { ProductService } from './product.service';
import { ListService } from './list.service';
import { ListItemService } from './list-item.service';
import { StorageService, STORAGE_KEYS } from './storage.service';
import { Category } from '../models/category.model';
import { Product } from '../models/product.model';
import { ListItem } from '../models/list-item.model';

const MIGRATION_FLAG_KEY = 'legacy_migrated_v1';
const LEGACY_STORAGE_KEY = 'itens';

interface LegacyItem {
  id?: string;
  qtd?: number;
  valor?: number;
  descricao?: string;
  noCarrinho?: boolean;
  categoria?: string;
}

@Injectable({
  providedIn: 'root',
})
export class MigrationService {
  constructor(
    private categoryService: CategoryService,
    private productService: ProductService,
    private listService: ListService,
    private listItemService: ListItemService,
    private storage: StorageService
  ) {}

  /**
   * Executa a migração automática do localStorage antigo para o SQLite relacional
   */
  async checkAndMigrate(): Promise<boolean> {
    const isMigrated = localStorage.getItem(MIGRATION_FLAG_KEY) === 'true';
    if (isMigrated) {
      return false;
    }

    const rawData = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!rawData) {
      // Nenhum dado legado para migrar
      localStorage.setItem(MIGRATION_FLAG_KEY, 'true');
      return false;
    }

    try {
      const items: LegacyItem[] = JSON.parse(rawData);
      if (!Array.isArray(items) || items.length === 0) {
        localStorage.setItem(MIGRATION_FLAG_KEY, 'true');
        return false;
      }

      console.log(`[MigrationService] Iniciando migração de ${items.length} itens do legado...`);

      // 1. Cria a lista inicial ativa que receberá os itens
      const migrationList = await this.listService.create('Lista Migrada');
      // Promove a lista inicial a lista de referência
      await this.listService.setAsReference(migrationList.id);

      // Cache em memória para evitar buscas repetidas
      const categoryMap = new Map<string, string>(); // nome -> id
      const productMap = new Map<string, string>();  // nome -> id

      for (const item of items) {
        if (!item.descricao || item.descricao.trim() === '') {
          continue;
        }

        const categoryName = (item.categoria || 'OUTROS').trim().toUpperCase();
        const productName = item.descricao.trim();

        // 2. Mapeia ou cria categoria
        let categoryId = categoryMap.get(categoryName);
        if (!categoryId) {
          const category = await this.categoryService.getOrCreate(categoryName);
          categoryId = category.id;
          categoryMap.set(categoryName, categoryId);
        }

        // 3. Mapeia ou cria produto no catálogo geral
        let productId = productMap.get(productName.toLowerCase());
        if (!productId) {
          const product = await this.productService.getOrCreateFastTrack(
            productName,
            categoryId
          );
          productId = product.id;
          productMap.set(productName.toLowerCase(), productId);
        }

        // 4. Cria o item na lista de compras
        const quantity = item.qtd && item.qtd > 0 ? Number(item.qtd) : 1;
        const totalPrice = item.valor && item.valor > 0 ? Number(item.valor) : 0;
        const unitPrice = totalPrice > 0 ? Math.round((totalPrice / quantity + Number.EPSILON) * 100) / 100 : 0;

        await this.listItemService.create({
          list_id: migrationList.id,
          product_id: productId,
          brand: '',
          purchase_quantity: quantity,
          unit_primary: 'un',
          conversion_type: 'MULTIPLY',
          conversion_factor: 1.0,
          unit_secondary: 'un',
          unit_price_primary: unitPrice,
          price_per_secondary_unit: unitPrice,
          total_price: totalPrice,
          is_checked: item.noCarrinho ? 1 : 0,
        });
      }

      // 5. Marca flag de migração concluída
      localStorage.setItem(MIGRATION_FLAG_KEY, 'true');
      console.log('[MigrationService] Migração concluída com sucesso!');
      return true;
    } catch (error) {
      console.error('[MigrationService] Erro ao migrar dados legados:', error);
      return false;
    }
  }

  /**
   * Rotina de auto-cura: higieniza e unifica duplicatas de categorias e produtos existentes,
   * e corrige apontamentos órfãos de produtos para categorias inexistentes.
   */
  async cleanupAndDeduplicate(): Promise<void> {
    try {
      const [rawCategories, rawProducts, rawListItems] = await Promise.all([
        this.storage.get<Category[]>(STORAGE_KEYS.CATEGORIES),
        this.storage.get<Product[]>(STORAGE_KEYS.PRODUCTS),
        this.storage.get<ListItem[]>(STORAGE_KEYS.LIST_ITEMS),
      ]);

      const categories = rawCategories || [];
      const products = rawProducts || [];
      const listItems = rawListItems || [];

      if (!categories.length && !products.length) {
        return;
      }

      let categoriesChanged = false;
      let productsChanged = false;
      let itemsChanged = false;

      // 1. Deduplicação de categorias por nome normalizado (trim().toUpperCase())
      const uniqueCategories: Category[] = [];
      const categoryByName = new Map<string, Category>();
      const categoryIdRemap = new Map<string, string>(); // duplicateId -> canonicalId

      for (const cat of categories) {
        const normName = (cat.name || 'OUTROS').trim().toUpperCase();
        if (!categoryByName.has(normName)) {
          const canonical = { ...cat, name: normName };
          categoryByName.set(normName, canonical);
          uniqueCategories.push(canonical);
          categoryIdRemap.set(cat.id, canonical.id);
        } else {
          // Categoria duplicada encontrada!
          const canonical = categoryByName.get(normName)!;
          categoryIdRemap.set(cat.id, canonical.id);
          categoriesChanged = true;
        }
      }

      const validCategoryIds = new Set(uniqueCategories.map((c) => c.id));

      // 2. Higienização e deduplicação de produtos
      const uniqueProducts: Product[] = [];
      const productByName = new Map<string, Product>();
      const productIdRemap = new Map<string, string>(); // duplicateId -> canonicalId

      for (const prod of products) {
        const normName = (prod.name || '').trim().toLowerCase();
        // Corrige category_id se apontar para categoria duplicada ou inexistente
        let catId = prod.category_id ? (categoryIdRemap.get(prod.category_id) || prod.category_id) : null;
        if (catId && !validCategoryIds.has(catId)) {
          catId = null; // Órfão corrigido para null (vai para OUTROS)
          productsChanged = true;
        }

        if (!productByName.has(normName)) {
          const canonical = {
            ...prod,
            name: prod.name.trim(),
            category_id: catId,
          };
          productByName.set(normName, canonical);
          uniqueProducts.push(canonical);
          productIdRemap.set(prod.id, canonical.id);
          if (prod.category_id !== catId) {
            productsChanged = true;
          }
        } else {
          // Produto duplicado encontrado!
          const canonical = productByName.get(normName)!;
          productIdRemap.set(prod.id, canonical.id);
          if (!canonical.category_id && catId) {
            canonical.category_id = catId;
          }
          productsChanged = true;
        }
      }

      // 3. Remapeamento de ListItems para produtos canônicos
      const cleanedItems: ListItem[] = [];
      for (const item of listItems) {
        const canonicalProdId = productIdRemap.get(item.product_id) || item.product_id;
        if (canonicalProdId !== item.product_id) {
          itemsChanged = true;
          cleanedItems.push({
            ...item,
            product_id: canonicalProdId,
          });
        } else {
          cleanedItems.push(item);
        }
      }

      // Salva se houve qualquer alteração
      if (categoriesChanged) {
        await this.storage.set(STORAGE_KEYS.CATEGORIES, uniqueCategories);
      }
      if (productsChanged) {
        await this.storage.set(STORAGE_KEYS.PRODUCTS, uniqueProducts);
      }
      if (itemsChanged) {
        await this.storage.set(STORAGE_KEYS.LIST_ITEMS, cleanedItems);
        this.listItemService.invalidateCache();
      }

      if (categoriesChanged || productsChanged || itemsChanged) {
        console.log('[MigrationService] Auto-cura concluída: duplicatas e órfãos higienizados com sucesso.');
      }
    } catch (err) {
      console.warn('[MigrationService] Erro na rotina de auto-cura:', err);
    }
  }
}
