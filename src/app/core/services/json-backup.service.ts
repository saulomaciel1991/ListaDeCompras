import { Injectable } from '@angular/core';
import { v4 as uuidv4 } from 'uuid';
import { StorageService, STORAGE_KEYS } from './storage.service';
import { CategoryService } from './category.service';
import { ProductService } from './product.service';
import { ListService } from './list.service';
import { ListItemService } from './list-item.service';
import { UserDefaultsService } from './user-defaults.service';
import { Category } from '../models/category.model';
import { Product } from '../models/product.model';
import { ShoppingList } from '../models/list.model';
import { ListItem } from '../models/list-item.model';
import { UserDefaults } from '../models/user-defaults.model';

export interface FullBackupData {
  app: 'ListaDeCompras';
  version: 1;
  exported_at: string;
  categories: Category[];
  products: Product[];
  lists: ShoppingList[];
  list_items: ListItem[];
  user_defaults: UserDefaults;
}

export interface ImportResult {
  success: boolean;
  type: 'full_backup' | 'legacy_array';
  categoriesCount: number;
  productsCount: number;
  listsCount: number;
  itemsCount: number;
  message: string;
}

@Injectable({
  providedIn: 'root',
})
export class JsonBackupService {
  constructor(
    private storage: StorageService,
    private categoryService: CategoryService,
    private productService: ProductService,
    private listService: ListService,
    private listItemService: ListItemService,
    private userDefaultsService: UserDefaultsService
  ) {}

  /**
   * Exporta um snapshot completo de todas as tabelas em formato JSON
   */
  async exportSnapshot(): Promise<string> {
    const [categories, products, lists, listItems, userDefaults] =
      await Promise.all([
        this.categoryService.getAll(),
        this.productService.getAll(),
        this.listService.getAll(),
        (this.storage.get<ListItem[]>(STORAGE_KEYS.LIST_ITEMS)) || [],
        this.userDefaultsService.get(),
      ]);

    const backupData: FullBackupData = {
      app: 'ListaDeCompras',
      version: 1,
      exported_at: new Date().toISOString(),
      categories,
      products,
      lists,
      list_items: listItems || [],
      user_defaults: userDefaults,
    };

    return JSON.stringify(backupData, null, 2);
  }

  /**
   * Importa dados de um arquivo JSON (aceita tanto backup completo quanto arquivos legados)
   */
  async importData(
    jsonString: string,
    customListName?: string
  ): Promise<ImportResult> {
    let parsed: any;
    try {
      parsed = JSON.parse(jsonString);
    } catch {
      throw new Error('O arquivo fornecido não é um JSON válido.');
    }

    // 1. Caso seja um array legado de itens: [{ descricao, valor, qtd, noCarrinho, categoria }]
    if (Array.isArray(parsed)) {
      return this.importLegacyArray(parsed, customListName);
    }

    // 2. Caso seja um backup completo estruturado
    if (parsed.app === 'ListaDeCompras' && parsed.version === 1) {
      return this.importFullBackup(parsed);
    }

    throw new Error('Formato de arquivo não reconhecido.');
  }

  /**
   * Importa um array de itens legados consolidando produtos e categorias em lote
   */
  private async importLegacyArray(
    items: any[],
    listName?: string
  ): Promise<ImportResult> {
    const effectiveListName =
      listName || `Lista Importada (${new Date().toLocaleDateString('pt-BR')})`;

    // Carrega dados existentes uma única vez para processamento em batch na memória
    const [rawCategories, rawProducts, rawLists, rawItems] =
      await Promise.all([
        this.storage.get<Category[]>(STORAGE_KEYS.CATEGORIES),
        this.storage.get<Product[]>(STORAGE_KEYS.PRODUCTS),
        this.storage.get<ShoppingList[]>(STORAGE_KEYS.LISTS),
        this.storage.get<ListItem[]>(STORAGE_KEYS.LIST_ITEMS),
      ]);

    const categoriesList = rawCategories ? [...rawCategories] : [];
    const productsList = rawProducts ? [...rawProducts] : [];
    const listsList = rawLists ? [...rawLists] : [];
    const itemsList = rawItems ? [...rawItems] : [];

    // Índices em memória por nome normalizado
    const categoryByName = new Map<string, Category>();
    categoriesList.forEach((c) =>
      categoryByName.set(c.name.trim().toUpperCase(), c)
    );

    const productByName = new Map<string, Product>();
    productsList.forEach((p) =>
      productByName.set(p.name.trim().toLowerCase(), p)
    );

    // Cria nova lista
    const now = new Date().toISOString();
    const createdList: ShoppingList = {
      id: uuidv4(),
      name: effectiveListName.trim(),
      status: 'active',
      is_reference_price: listsList.length === 0 ? 1 : 0,
      completed_at: null,
      last_accessed_at: now,
      created_at: now,
      items_count: 0,
      total_cart: 0,
      total_pending: 0,
      total_estimated: 0,
    };
    listsList.push(createdList);

    let itemsCreated = 0;
    let productsCreated = 0;
    let categoriesCreated = 0;

    for (const item of items) {
      if (!item.descricao || item.descricao.trim() === '') {
        continue;
      }

      const catName = (item.categoria || 'OUTROS').trim().toUpperCase();
      const prodName = item.descricao.trim();

      // Categoria (busca ou cria no mapa em memória)
      let category = categoryByName.get(catName);
      if (!category) {
        const maxOrder = categoriesList.reduce(
          (max, c) => Math.max(max, c.order_index),
          -1
        );
        category = {
          id: uuidv4(),
          name: catName,
          order_index: maxOrder + 1,
        };
        categoriesList.push(category);
        categoryByName.set(catName, category);
        categoriesCreated++;
      }

      // Produto conceitual (busca ou cria no mapa em memória)
      const prodKey = prodName.toLowerCase();
      let product = productByName.get(prodKey);
      if (!product) {
        product = {
          id: uuidv4(),
          name: prodName,
          category_id: category.id,
          unit_primary: 'un',
          conversion_type: 'MULTIPLY',
          conversion_factor: 1.0,
          unit_secondary: 'un',
          created_at: now,
        };
        productsList.push(product);
        productByName.set(prodKey, product);
        productsCreated++;
      } else if (!product.category_id && category.id) {
        product.category_id = category.id;
      }

      const quantity = item.qtd && item.qtd > 0 ? Number(item.qtd) : 1;
      const totalPrice = item.valor && item.valor > 0 ? Number(item.valor) : 0;
      const unitPrice =
        totalPrice > 0
          ? Math.round((totalPrice / quantity + Number.EPSILON) * 100) / 100
          : 0;

      // Item na lista de compras
      itemsList.push({
        id: uuidv4(),
        list_id: createdList.id,
        product_id: product.id,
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
        created_at: now,
      });

      itemsCreated++;
    }

    // Persistência em lote única no Storage (zero loops e zero eventos concorrentes)
    await Promise.all([
      this.storage.set(STORAGE_KEYS.CATEGORIES, categoriesList),
      this.storage.set(STORAGE_KEYS.PRODUCTS, productsList),
      this.storage.set(STORAGE_KEYS.LISTS, listsList),
      this.storage.set(STORAGE_KEYS.LIST_ITEMS, itemsList),
    ]);

    this.listItemService.invalidateCache();

    return {
      success: true,
      type: 'legacy_array',
      categoriesCount: categoriesCreated,
      productsCount: productsCreated,
      listsCount: 1,
      itemsCount: itemsCreated,
      message: `Lista '${effectiveListName}' importada com sucesso com ${itemsCreated} itens.`,
    };
  }

  /**
   * Importa um backup completo mesclando com deduplicação por nome e remapeamento de IDs
   */
  private async importFullBackup(data: FullBackupData): Promise<ImportResult> {
    const [rawCategories, rawProducts, rawLists, rawItems] =
      await Promise.all([
        this.storage.get<Category[]>(STORAGE_KEYS.CATEGORIES),
        this.storage.get<Product[]>(STORAGE_KEYS.PRODUCTS),
        this.storage.get<ShoppingList[]>(STORAGE_KEYS.LISTS),
        this.storage.get<ListItem[]>(STORAGE_KEYS.LIST_ITEMS),
      ]);

    const categoriesList = rawCategories ? [...rawCategories] : [];
    const productsList = rawProducts ? [...rawProducts] : [];
    const listsList = rawLists ? [...rawLists] : [];
    const itemsList = rawItems ? [...rawItems] : [];

    // Mapas para deduplicação canônica por nome normalizado
    const categoryByName = new Map<string, Category>();
    categoriesList.forEach((c) =>
      categoryByName.set(c.name.trim().toUpperCase(), c)
    );

    const categoryIdRemap = new Map<string, string>(); // oldId -> canonicalId
    if (data.categories) {
      for (const cat of data.categories) {
        const key = cat.name.trim().toUpperCase();
        const existing = categoryByName.get(key);
        if (existing) {
          categoryIdRemap.set(cat.id, existing.id);
        } else {
          categoriesList.push(cat);
          categoryByName.set(key, cat);
          categoryIdRemap.set(cat.id, cat.id);
        }
      }
    }

    const productByName = new Map<string, Product>();
    productsList.forEach((p) =>
      productByName.set(p.name.trim().toLowerCase(), p)
    );

    const productIdRemap = new Map<string, string>(); // oldId -> canonicalId
    if (data.products) {
      for (const prod of data.products) {
        const key = prod.name.trim().toLowerCase();
        const remappedCatId = prod.category_id
          ? categoryIdRemap.get(prod.category_id) || null
          : null;

        const existing = productByName.get(key);
        if (existing) {
          productIdRemap.set(prod.id, existing.id);
          if (!existing.category_id && remappedCatId) {
            existing.category_id = remappedCatId;
          }
        } else {
          const newProd: Product = {
            ...prod,
            category_id: remappedCatId,
          };
          productsList.push(newProd);
          productByName.set(key, newProd);
          productIdRemap.set(prod.id, prod.id);
        }
      }
    }

    // Listas
    const listIdSet = new Set(listsList.map((l) => l.id));
    if (data.lists) {
      for (const l of data.lists) {
        if (!listIdSet.has(l.id)) {
          listsList.push(l);
          listIdSet.add(l.id);
        }
      }
    }

    // List Items com remapeamento de produto
    const itemIdSet = new Set(itemsList.map((i) => i.id));
    if (data.list_items) {
      for (const item of data.list_items) {
        const canonicalProdId =
          productIdRemap.get(item.product_id) || item.product_id;
        const remappedItem: ListItem = {
          ...item,
          product_id: canonicalProdId,
        };

        if (!itemIdSet.has(remappedItem.id)) {
          itemsList.push(remappedItem);
          itemIdSet.add(remappedItem.id);
        }
      }
    }

    // Gravação única e atômica
    await Promise.all([
      this.storage.set(STORAGE_KEYS.CATEGORIES, categoriesList),
      this.storage.set(STORAGE_KEYS.PRODUCTS, productsList),
      this.storage.set(STORAGE_KEYS.LISTS, listsList),
      this.storage.set(STORAGE_KEYS.LIST_ITEMS, itemsList),
    ]);

    this.listItemService.invalidateCache();

    if (data.user_defaults) {
      await this.userDefaultsService.update(data.user_defaults);
    }

    return {
      success: true,
      type: 'full_backup',
      categoriesCount: data.categories?.length || 0,
      productsCount: data.products?.length || 0,
      listsCount: data.lists?.length || 0,
      itemsCount: data.list_items?.length || 0,
      message: 'Backup completo restaurado com sucesso!',
    };
  }
}
