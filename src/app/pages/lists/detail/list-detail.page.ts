import { Component, OnInit, OnDestroy, ChangeDetectorRef, NgZone } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import {
  AlertController,
  IonicModule,
  ToastController,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import { Subscription } from 'rxjs';
import {
  add,
  arrowBack,
  cartOutline,
  checkmarkCircle,
  checkmarkCircleOutline,
  createOutline,
  trashOutline,
  star,
  ellipsisVertical,
  pricetagOutline,
  checkmarkOutline,
  closeOutline,
  alertCircleOutline,
  chevronDownOutline,
  chevronUpOutline,
  chevronForwardOutline,
  refreshOutline,
  searchOutline,
  filterOutline,
  gitCompareOutline,
  downloadOutline,
  checkmarkDoneOutline,
  checkboxOutline,
  folderOpenOutline,
  addCircleOutline,
} from 'ionicons/icons';
import { ListService } from '../../../core/services/list.service';
import { ListItemService } from '../../../core/services/list-item.service';
import { ProductService } from '../../../core/services/product.service';
import { CategoryService } from '../../../core/services/category.service';
import { UserDefaultsService } from '../../../core/services/user-defaults.service';
import { StorageService, STORAGE_KEYS } from '../../../core/services/storage.service';
import {
  PricingEngineService,
  PricingSource,
  PricingState,
} from '../../../core/services/pricing-engine.service';
import { ShoppingList } from '../../../core/models/list.model';
import { ListItem } from '../../../core/models/list-item.model';
import { Product, ConversionType } from '../../../core/models/product.model';
import { Category } from '../../../core/models/category.model';
import { UserDefaults } from '../../../core/models/user-defaults.model';

interface CategoryGroup {
  categoryId: string | null;
  categoryName: string;
  orderIndex: number;
  pendingItems: ListItem[];
  purchasedItems: ListItem[];
  items: ListItem[];
}

export interface CompareCategoryGroup {
  categoryId: string | null;
  categoryName: string;
  orderIndex: number;
  items: ListItem[];
}

@Component({
  selector: 'app-list-detail',
  templateUrl: './list-detail.page.html',
  styleUrls: ['./list-detail.page.scss'],
  standalone: true,
  imports: [CommonModule, FormsModule, IonicModule],
})
export class ListDetailPage implements OnInit, OnDestroy {
  listId!: string;
  shoppingList: ShoppingList | null = null;
  groupedItems: CategoryGroup[] = [];
  allItems: ListItem[] = [];
  categories: Category[] = [];
  searchTerm = '';
  selectedCategoryId = '';
  isLoading = false;
  collapsedCategories: { [key: string]: boolean } = {};
  private sub = new Subscription();
  private isLocalToggle = false;

  // Totais agregados
  totalCart = 0;
  totalPending = 0;
  totalGeneral = 0;

  userDefaults!: UserDefaults;

  // Controle do Modal de Inclusão/Edição
  isModalOpen = false;
  isEditing = false;
  editingItemId: string | null = null;
  viewMode: 'basic' | 'complete' = 'basic';

  // Controle do Modal de Comparação e Importação
  isCompareModalOpen = false;
  compareSourceListId = '';
  availableSourceLists: ShoppingList[] = [];
  compareMissingItems: ListItem[] = [];
  compareMissingGroups: CompareCategoryGroup[] = [];
  selectedCompareItemIds = new Set<string>();
  isComparing = false;

  // Controle do Modal de Adicionar Produtos por Categoria
  isCategoryAddModalOpen = false;
  categoryAddName = '';
  categoryAddAvailableProducts: Product[] = [];
  selectedCategoryAddProductIds = new Set<string>();

  // Catálogo para Autocomplete
  catalogProducts: Product[] = [];
  filteredCatalog: Product[] = [];
  productSearchTerm = '';
  selectedProduct: Product | null = null;

  // Formulário do Item (Strings flexíveis para suportar vírgula pt-BR)
  formBrand = '';
  formQuantity = '1';
  formUnitPrimary = 'un';
  formConversionType: ConversionType = 'MULTIPLY';
  formConversionFactor = '1';
  formUnitSecondary = 'un';
  formUnitPricePrimary = '';
  formPricePerSecondaryUnit = '';
  formTotalPrice = '';

  public currencyFormatter = new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private listService: ListService,
    private listItemService: ListItemService,
    private productService: ProductService,
    private categoryService: CategoryService,
    private userDefaultsService: UserDefaultsService,
    private storageService: StorageService,
    private pricingEngine: PricingEngineService,
    private alertController: AlertController,
    private toastController: ToastController,
    private cdr: ChangeDetectorRef,
    private ngZone: NgZone
  ) {
    addIcons({
      add,
      arrowBack,
      cartOutline,
      checkmarkCircle,
      checkmarkCircleOutline,
      createOutline,
      trashOutline,
      star,
      ellipsisVertical,
      pricetagOutline,
      checkmarkOutline,
      closeOutline,
      alertCircleOutline,
      chevronDownOutline,
      chevronUpOutline,
      chevronForwardOutline,
      refreshOutline,
      searchOutline,
      filterOutline,
      gitCompareOutline,
      downloadOutline,
      checkmarkDoneOutline,
      checkboxOutline,
      folderOpenOutline,
      addCircleOutline,
    });
  }

  async ngOnInit() {
    this.listId = this.route.snapshot.paramMap.get('id') || '';
    this.userDefaults = await this.userDefaultsService.get();
    this.viewMode = this.userDefaults.default_view_mode || 'basic';
    await this.carregarDados();

    this.sub.add(
      this.storageService.dataChanged$.subscribe((key) => {
        if (this.isLocalToggle) {
          return;
        }
        if (
          key === STORAGE_KEYS.LIST_ITEMS ||
          key === STORAGE_KEYS.LISTS ||
          key === STORAGE_KEYS.PRODUCTS ||
          key === STORAGE_KEYS.CATEGORIES ||
          key === '*'
        ) {
          this.ngZone.run(() => this.carregarDados(false));
        }
      })
    );
  }

  ngOnDestroy() {
    this.sub.unsubscribe();
  }

  ionViewWillEnter() {
    if (this.listId) {
      this.carregarDados(false);
    }
  }

  get hasUncategorizedItems(): boolean {
    return this.allItems.some((it) => !it.category_id);
  }

  async carregarDados(showLoading = true) {
    if (showLoading && this.allItems.length === 0) {
      this.isLoading = true;
      this.cdr.detectChanges();
    }
    try {
      const [list, items, prods, cats] = await Promise.all([
        this.listService.getById(this.listId),
        this.listItemService.getByListId(this.listId),
        this.productService.getAll(),
        this.categoryService.getAll(),
      ]);

      if (!list) {
        this.mostrarToast('Lista não encontrada.');
        this.router.navigate(['/lists']);
        return;
      }

      this.shoppingList = list;
      this.allItems = items;
      this.catalogProducts = prods;
      this.categories = cats;
      this.aplicarFiltros();
      this.recalcularTotais();
    } catch (err) {
      console.error('Erro ao carregar dados da lista:', err);
      this.mostrarToast('Erro ao carregar dados.');
    } finally {
      this.isLoading = false;
      this.cdr.detectChanges();
    }
  }

  onSearchChange(event?: any) {
    if (event && event.detail !== undefined) {
      this.searchTerm = event.detail.value || '';
    }
    this.aplicarFiltros();
  }

  onSearchClear() {
    this.searchTerm = '';
    this.aplicarFiltros();
  }

  onCategoryChange(event?: any) {
    if (event && event.detail !== undefined) {
      this.selectedCategoryId = event.detail.value || '';
    }
    this.aplicarFiltros();
  }

  limparFiltros() {
    this.searchTerm = '';
    this.selectedCategoryId = '';
    this.aplicarFiltros();
  }

  aplicarFiltros() {
    let filtrados = [...this.allItems];

    // Filtro de texto (nome do produto ou marca)
    const termo = (this.searchTerm || '').trim().toLowerCase();
    if (termo) {
      filtrados = filtrados.filter((it) =>
        (it.product_name || '').toLowerCase().includes(termo) ||
        (it.brand || '').toLowerCase().includes(termo)
      );
    }

    // Filtro por categoria (ou sem categoria canônico OUTROS)
    if (this.selectedCategoryId) {
      if (this.selectedCategoryId === 'OUTROS') {
        filtrados = filtrados.filter((it) => !it.category_id);
      } else {
        filtrados = filtrados.filter((it) => it.category_id === this.selectedCategoryId);
      }
    }

    this.agruparItensPorCategoria(filtrados);
    this.cdr.detectChanges();
  }

  agruparItensPorCategoria(items: ListItem[]) {
    const groupsMap = new Map<string, CategoryGroup>();

    for (const item of items) {
      // Se não tiver category_id válido, agrupa sob a chave canônica 'OUTROS'
      const key = item.category_id ? item.category_id : 'OUTROS';
      if (!groupsMap.has(key)) {
        groupsMap.set(key, {
          categoryId: item.category_id || null,
          categoryName: item.category_id ? (item.category_name || 'OUTROS') : 'OUTROS',
          orderIndex: item.category_id ? (item.category_order_index ?? 999) : 9999,
          pendingItems: [],
          purchasedItems: [],
          items: [],
        });
      }

      const group = groupsMap.get(key)!;
      if (item.is_checked === 1) {
        group.purchasedItems.push(item);
      } else {
        group.pendingItems.push(item);
      }
    }

    // Ordena itens dentro de cada corredor
    for (const group of groupsMap.values()) {
      group.pendingItems.sort((a, b) =>
        (a.product_name || '').localeCompare(b.product_name || '')
      );
      group.purchasedItems.sort((a, b) =>
        (a.product_name || '').localeCompare(b.product_name || '')
      );
      group.items = [...group.pendingItems, ...group.purchasedItems];
    }

    // Corredores com itens pendentes primeiro; corredores 100% concluídos ao final
    this.groupedItems = Array.from(groupsMap.values()).sort((a, b) => {
      const aDone = a.pendingItems.length === 0 ? 1 : 0;
      const bDone = b.pendingItems.length === 0 ? 1 : 0;
      if (aDone !== bDone) {
        return aDone - bDone;
      }
      if (a.orderIndex !== b.orderIndex) {
        return a.orderIndex - b.orderIndex;
      }
      return a.categoryName.localeCompare(b.categoryName);
    });
  }

  recalcularTotais() {
    this.totalCart = this.allItems
      .filter((it) => it.is_checked === 1)
      .reduce((acc, it) => acc + (it.total_price || 0), 0);

    this.totalPending = this.allItems
      .filter((it) => it.is_checked === 0)
      .reduce((acc, it) => acc + (it.total_price || 0), 0);

    this.totalGeneral = this.totalCart + this.totalPending;
    this.cdr.detectChanges();
  }

  async toggleChecked(item: ListItem) {
    const novoStatus = item.is_checked === 1 ? 0 : 1;
    item.is_checked = novoStatus;

    // Reorganiza imediatamente na memória respeitando filtros ativos (resposta instantânea)
    this.aplicarFiltros();
    this.recalcularTotais();

    this.isLocalToggle = true;
    try {
      await this.listItemService.toggleChecked(item.id, novoStatus === 1);
    } catch (err) {
      console.error('Erro ao alternar carrinho:', err);
      item.is_checked = novoStatus === 1 ? 0 : 1; // reverte em falha
      this.aplicarFiltros();
      this.recalcularTotais();
    } finally {
      setTimeout(() => {
        this.isLocalToggle = false;
      }, 150);
    }
  }

  toggleCollapsePurchased(groupKey: string) {
    this.collapsedCategories[groupKey] = !this.collapsedCategories[groupKey];
    this.cdr.detectChanges();
  }

  isPurchasedCollapsed(groupKey: string): boolean {
    return !!this.collapsedCategories[groupKey];
  }

  trackByGroupId(index: number, group: CategoryGroup): string {
    return group.categoryId || group.categoryName;
  }

  trackByItemId(index: number, item: ListItem): string {
    return item.id;
  }

  async abrirModalNovoItem() {
    this.isEditing = false;
    this.editingItemId = null;
    this.selectedProduct = null;
    this.productSearchTerm = '';
    this.filteredCatalog = [];

    this.formBrand = '';
    this.formQuantity = this.formatBrQuantity(this.userDefaults.default_quantity || 1);
    this.formUnitPrimary = this.userDefaults.default_unit_primary || 'un';
    this.formConversionType = this.userDefaults.default_conversion_type || 'MULTIPLY';
    this.formConversionFactor = this.formatBrQuantity(this.userDefaults.default_conversion_factor || 1.0);
    this.formUnitSecondary = this.userDefaults.default_unit_secondary || 'un';
    this.formUnitPricePrimary = '';
    this.formPricePerSecondaryUnit = '';
    this.formTotalPrice = '';

    this.isModalOpen = true;
    this.cdr.detectChanges();
  }

  async editarItem(item: ListItem) {
    this.isEditing = true;
    this.editingItemId = item.id;
    this.selectedProduct =
      this.catalogProducts.find((p) => p.id === item.product_id) || null;
    this.productSearchTerm = item.product_name || '';
    this.filteredCatalog = [];

    this.formBrand = item.brand || '';
    this.formQuantity = this.formatBrQuantity(item.purchase_quantity);
    this.formUnitPrimary = item.unit_primary;
    this.formConversionType = item.conversion_type;
    this.formConversionFactor = this.formatBrQuantity(item.conversion_factor);
    this.formUnitSecondary = item.unit_secondary;
    this.formUnitPricePrimary = item.unit_price_primary > 0 ? this.formatBrCurrency(item.unit_price_primary) : '';
    this.formPricePerSecondaryUnit = item.price_per_secondary_unit > 0 ? this.formatBrSecondary(item.price_per_secondary_unit) : '';
    this.formTotalPrice = item.total_price > 0 ? this.formatBrCurrency(item.total_price) : '';

    this.isModalOpen = true;
    this.cdr.detectChanges();
  }

  fecharModal() {
    this.isModalOpen = false;
    this.cdr.detectChanges();
  }

  onProductSearchInput(event: any) {
    const val = (event.detail.value || '').trim().toLowerCase();
    this.productSearchTerm = event.detail.value || '';
    if (!val) {
      this.filteredCatalog = [];
      return;
    }

    this.filteredCatalog = this.catalogProducts
      .filter((p) => p.name.toLowerCase().includes(val))
      .slice(0, 8);
  }

  selecionarProduto(prod: Product) {
    this.selectedProduct = prod;
    this.productSearchTerm = prod.name;
    this.formUnitPrimary = prod.unit_primary;
    this.formConversionType = prod.conversion_type;
    this.formConversionFactor = this.formatBrQuantity(prod.conversion_factor);
    this.formUnitSecondary = prod.unit_secondary;
    this.filteredCatalog = [];

    // Recalcula campos com novos parâmetros
    this.onFieldChange('conversion');
  }

  // Fast-track: Cadastrar novo produto no catálogo instantaneamente
  async criarProdutoInline() {
    const nomeLimpo = this.productSearchTerm.trim();
    if (!nomeLimpo) {
      return;
    }

    try {
      const novoProduto = await this.productService.getOrCreateFastTrack(
        nomeLimpo,
        null,
        this.userDefaults
      );
      this.catalogProducts.push(novoProduto);
      this.selecionarProduto(novoProduto);
      this.mostrarToast(`Produto '${novoProduto.name}' criado no catálogo!`);
    } catch (err) {
      console.error('Erro no cadastro rápido:', err);
      this.mostrarToast('Erro ao cadastrar produto.');
    }
  }

  // Helpers de Formatação e Parse pt-BR
  parseBrDecimal(val: any): number {
    if (val === null || val === undefined) return 0;
    if (typeof val === 'number') return isNaN(val) ? 0 : val;
    let str = String(val).trim();
    if (!str) return 0;

    // Se contiver tanto '.' quanto ',', no Brasil '.' é milhar e ',' é decimal (ex: 1.250,50)
    if (str.includes('.') && str.includes(',')) {
      str = str.replace(/\./g, '').replace(',', '.');
    } else if (str.includes(',')) {
      // Apenas vírgula: é o separador decimal brasileiro (ex: 10,50)
      str = str.replace(',', '.');
    }

    const num = parseFloat(str);
    return isNaN(num) ? 0 : num;
  }

  formatBrCurrency(val: number): string {
    if (!val || val <= 0) return '';
    return val.toLocaleString('pt-BR', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }

  formatBrSecondary(val: number): string {
    if (!val || val <= 0) return '';
    return val.toLocaleString('pt-BR', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 4,
    });
  }

  formatBrQuantity(val: number): string {
    if (!val || val <= 0) return '';
    if (Number.isInteger(val)) {
      return String(val);
    }
    return val.toLocaleString('pt-BR', {
      minimumFractionDigits: 1,
      maximumFractionDigits: 3,
    });
  }

  // Motor Reativo de Cálculos
  onFieldChange(source: PricingSource) {
    const qty = this.parseBrDecimal(this.formQuantity) || 1;
    const factor = this.parseBrDecimal(this.formConversionFactor) || 1;
    const type = this.formConversionType || 'MULTIPLY';
    const up = this.parseBrDecimal(this.formUnitPricePrimary);
    const us = this.parseBrDecimal(this.formPricePerSecondaryUnit);
    const pt = this.parseBrDecimal(this.formTotalPrice);

    const state: PricingState = {
      purchase_quantity: qty,
      conversion_type: type,
      conversion_factor: factor,
      unit_price_primary: up,
      price_per_secondary_unit: us,
      total_price: pt,
    };

    const newState = this.pricingEngine.recalculate(state, source);

    switch (source) {
      case 'unit_price_primary':
        // Usuário digitando no Valor Unitário:
        // Mantém formUnitPricePrimary intacto (evita quebrar digitação/vírgula do usuário)
        this.formTotalPrice = newState.total_price > 0 ? this.formatBrCurrency(newState.total_price) : '';
        this.formPricePerSecondaryUnit = newState.price_per_secondary_unit > 0 ? this.formatBrSecondary(newState.price_per_secondary_unit) : '';
        break;

      case 'total_price':
        // Usuário digitando no Preço Total:
        // Mantém formTotalPrice intacto
        this.formUnitPricePrimary = newState.unit_price_primary > 0 ? this.formatBrCurrency(newState.unit_price_primary) : '';
        this.formPricePerSecondaryUnit = newState.price_per_secondary_unit > 0 ? this.formatBrSecondary(newState.price_per_secondary_unit) : '';
        break;

      case 'purchase_quantity':
        // Quantidade mudou:
        if (up > 0) {
          this.formTotalPrice = newState.total_price > 0 ? this.formatBrCurrency(newState.total_price) : '';
        } else if (pt > 0) {
          this.formUnitPricePrimary = newState.unit_price_primary > 0 ? this.formatBrCurrency(newState.unit_price_primary) : '';
        }
        break;

      case 'unit_price_secondary':
        // Usuário digitando no Preço Secundário (modo completo)
        this.formUnitPricePrimary = newState.unit_price_primary > 0 ? this.formatBrCurrency(newState.unit_price_primary) : '';
        this.formTotalPrice = newState.total_price > 0 ? this.formatBrCurrency(newState.total_price) : '';
        break;

      case 'conversion':
        // Mudança no tipo de conversão ou fator
        this.formPricePerSecondaryUnit = newState.price_per_secondary_unit > 0 ? this.formatBrSecondary(newState.price_per_secondary_unit) : '';
        break;
    }
  }

  onFieldBlur(field: 'purchase_quantity' | 'unit_price_primary' | 'total_price' | 'unit_price_secondary' | 'conversion') {
    switch (field) {
      case 'purchase_quantity': {
        const qty = this.parseBrDecimal(this.formQuantity);
        if (qty > 0) {
          this.formQuantity = this.formatBrQuantity(qty);
        }
        break;
      }
      case 'unit_price_primary': {
        const up = this.parseBrDecimal(this.formUnitPricePrimary);
        if (up > 0) {
          this.formUnitPricePrimary = this.formatBrCurrency(up);
        }
        break;
      }
      case 'total_price': {
        const pt = this.parseBrDecimal(this.formTotalPrice);
        if (pt > 0) {
          this.formTotalPrice = this.formatBrCurrency(pt);
        }
        break;
      }
      case 'unit_price_secondary': {
        const us = this.parseBrDecimal(this.formPricePerSecondaryUnit);
        if (us > 0) {
          this.formPricePerSecondaryUnit = this.formatBrSecondary(us);
        }
        break;
      }
      case 'conversion': {
        const factor = this.parseBrDecimal(this.formConversionFactor);
        if (factor > 0) {
          this.formConversionFactor = this.formatBrQuantity(factor);
        }
        break;
      }
    }
  }

  async alternarModoVisualizacao() {
    this.viewMode = this.viewMode === 'basic' ? 'complete' : 'basic';
    await this.userDefaultsService.update({ default_view_mode: this.viewMode });
    this.cdr.detectChanges();
  }

  async salvarItem() {
    if (!this.selectedProduct && !this.productSearchTerm.trim()) {
      this.mostrarToast('Informe ou selecione o produto.');
      return;
    }

    try {
      // Se não selecionou explicitamente do catálogo, cria via fast-track
      let prod = this.selectedProduct;
      if (!prod) {
        prod = await this.productService.getOrCreateFastTrack(
          this.productSearchTerm.trim(),
          null,
          this.userDefaults
        );
        this.catalogProducts.push(prod);
      }

      const finalQuantity = this.parseBrDecimal(this.formQuantity) || 1;
      let finalUnitPrice = this.parseBrDecimal(this.formUnitPricePrimary);
      let finalTotalPrice = this.parseBrDecimal(this.formTotalPrice);

      // Garantir consistência caso um tenha sido informado e o outro não
      if (finalUnitPrice > 0 && finalTotalPrice === 0) {
        finalTotalPrice = this.pricingEngine.round2(finalUnitPrice * finalQuantity);
      } else if (finalTotalPrice > 0 && finalUnitPrice === 0) {
        finalUnitPrice = this.pricingEngine.round2(finalTotalPrice / finalQuantity);
      }

      const factor = this.parseBrDecimal(this.formConversionFactor) || 1.0;
      const finalSecondaryPrice =
        this.parseBrDecimal(this.formPricePerSecondaryUnit) ||
        (this.formConversionType === 'MULTIPLY'
          ? this.pricingEngine.round4(finalUnitPrice / factor)
          : this.pricingEngine.round4(finalUnitPrice * factor));

      if (this.isEditing && this.editingItemId) {
        const itemExistente = this.allItems.find((it) => it.id === this.editingItemId);
        await this.listItemService.update({
          id: this.editingItemId,
          list_id: this.listId,
          product_id: prod.id,
          brand: this.formBrand.trim(),
          purchase_quantity: finalQuantity,
          unit_primary: this.formUnitPrimary || 'un',
          conversion_type: this.formConversionType,
          conversion_factor: factor,
          unit_secondary: this.formUnitSecondary || 'un',
          unit_price_primary: finalUnitPrice,
          price_per_secondary_unit: finalSecondaryPrice,
          total_price: finalTotalPrice,
          is_checked: itemExistente?.is_checked || 0,
          created_at: itemExistente?.created_at || new Date().toISOString(),
        });
        this.mostrarToast('Item atualizado!');
      } else {
        await this.listItemService.create({
          list_id: this.listId,
          product_id: prod.id,
          brand: this.formBrand.trim(),
          purchase_quantity: finalQuantity,
          unit_primary: this.formUnitPrimary || 'un',
          conversion_type: this.formConversionType,
          conversion_factor: factor,
          unit_secondary: this.formUnitSecondary || 'un',
          unit_price_primary: finalUnitPrice,
          price_per_secondary_unit: finalSecondaryPrice,
          total_price: finalTotalPrice,
          is_checked: 0,
        });
        this.mostrarToast('Item adicionado à lista!');
      }

      this.fecharModal();
      await this.carregarDados();
    } catch (err) {
      console.error('Erro ao salvar item:', err);
      this.mostrarToast('Erro ao salvar item.');
    }
  }

  async confirmarExclusaoItem(item: ListItem) {
    const alert = await this.alertController.create({
      header: 'Remover Item',
      message: `Deseja remover '${item.product_name}' da lista?`,
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        {
          text: 'Remover',
          role: 'destructive',
          handler: () => {
            this.ngZone.run(async () => {
              try {
                await this.listItemService.delete(item.id);
                this.mostrarToast('Item removido.');
                await this.carregarDados();
              } catch (err) {
                console.error('Erro ao excluir item:', err);
                this.mostrarToast('Erro ao remover item.');
              }
            });
          },
        },
      ],
    });

    await alert.present();
  }

  async limparCarrinho() {
    const alert = await this.alertController.create({
      header: 'Esvaziar Carrinho',
      message: 'Deseja desmarcar todos os itens comprados desta lista?',
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        {
          text: 'Desmarcar Todos',
          handler: () => {
            this.ngZone.run(async () => {
              try {
                await this.listItemService.clearCart(this.listId);
                this.mostrarToast('Todos os itens foram desmarcados.');
                await this.carregarDados();
              } catch (err) {
                console.error('Erro ao esvaziar carrinho:', err);
                this.mostrarToast('Erro ao atualizar carrinho.');
              }
            });
          },
        },
      ],
    });

    await alert.present();
  }

  async renomearLista() {
    if (!this.shoppingList) return;

    const alert = await this.alertController.create({
      header: 'Renomear Lista',
      inputs: [
        {
          name: 'name',
          type: 'text',
          value: this.shoppingList.name,
          placeholder: 'Nome da lista',
        },
      ],
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        {
          text: 'Salvar',
          handler: (data) => {
            if (!data.name || data.name.trim() === '') {
              this.mostrarToast('O nome da lista não pode ser vazio.');
              return false;
            }
            this.ngZone.run(async () => {
              try {
                await this.listService.rename(this.listId, data.name);
                if (this.shoppingList) {
                  this.shoppingList.name = data.name.trim();
                }
                this.mostrarToast('Nome da lista atualizado!');
                this.cdr.detectChanges();
              } catch (err) {
                console.error('Erro ao renomear lista:', err);
                this.mostrarToast('Erro ao renomear lista.');
              }
            });
            return true;
          },
        },
      ],
    });

    await alert.present();
  }

  voltarParaListas() {
    this.router.navigate(['/lists']);
  }

  // --- Métodos de Comparação e Importação de Listas ---

  async abrirModalComparar() {
    this.isCompareModalOpen = true;
    this.compareSourceListId = '';
    this.compareMissingItems = [];
    this.selectedCompareItemIds.clear();

    const allLists = await this.listService.getAll();
    this.availableSourceLists = allLists.filter((l) => l.id !== this.listId);

    // Pré-seleciona a lista de referência (se houver e não for a atual)
    const refList = this.availableSourceLists.find((l) => l.is_reference_price === 1);
    if (refList) {
      this.compareSourceListId = refList.id;
      await this.executarComparacao();
    }
    this.cdr.detectChanges();
  }

  fecharModalComparar() {
    this.isCompareModalOpen = false;
    this.compareSourceListId = '';
    this.compareMissingItems = [];
    this.compareMissingGroups = [];
    this.selectedCompareItemIds.clear();
    this.cdr.detectChanges();
  }

  async aoMudarListaOrigemComparacao(event: any) {
    this.compareSourceListId = event.detail.value || '';
    await this.executarComparacao();
  }

  async executarComparacao() {
    if (!this.compareSourceListId) {
      this.compareMissingItems = [];
      this.compareMissingGroups = [];
      this.selectedCompareItemIds.clear();
      return;
    }

    this.isComparing = true;
    this.cdr.detectChanges();

    try {
      const missing = await this.listItemService.getMissingItemsBetweenLists(
        this.compareSourceListId,
        this.listId
      );
      this.compareMissingItems = missing;
      // Por padrão, já marca todos os itens ausentes para conveniência
      this.selectedCompareItemIds = new Set(missing.map((m) => m.id));

      // Agrupa os itens ausentes por categoria para seleção mestre ou avulsa
      const groupMap = new Map<string, CompareCategoryGroup>();
      for (const item of missing) {
        const catName = item.category_name || 'OUTROS';
        const catId = item.category_id || null;
        const catOrder = item.category_order_index !== undefined ? item.category_order_index : 999;
        const key = catId || catName;

        if (!groupMap.has(key)) {
          groupMap.set(key, {
            categoryId: catId,
            categoryName: catName,
            orderIndex: catOrder,
            items: [],
          });
        }
        groupMap.get(key)!.items.push(item);
      }

      this.compareMissingGroups = Array.from(groupMap.values()).sort((a, b) => {
        if (a.orderIndex !== b.orderIndex) return a.orderIndex - b.orderIndex;
        return a.categoryName.localeCompare(b.categoryName);
      });
    } catch (err) {
      console.error('Erro ao comparar listas:', err);
      this.mostrarToast('Erro ao comparar listas.');
    } finally {
      this.isComparing = false;
      this.cdr.detectChanges();
    }
  }

  // Métodos de seleção por categoria no modal de comparação
  isCategoryGroupAllSelected(group: CompareCategoryGroup): boolean {
    if (!group.items.length) return false;
    return group.items.every((i) => this.selectedCompareItemIds.has(i.id));
  }

  getCategoryGroupSelectedCount(group: CompareCategoryGroup): number {
    return group.items.filter((i) => this.selectedCompareItemIds.has(i.id)).length;
  }

  toggleCategoryGroupSelection(group: CompareCategoryGroup, event?: any) {
    if (event) {
      event.stopPropagation();
    }
    const allSelected = this.isCategoryGroupAllSelected(group);
    if (allSelected) {
      // Remove a categoria inteira da seleção
      group.items.forEach((i) => this.selectedCompareItemIds.delete(i.id));
    } else {
      // Adiciona a categoria inteira à seleção
      group.items.forEach((i) => this.selectedCompareItemIds.add(i.id));
    }
    this.cdr.detectChanges();
  }

  get isAllCompareSelected(): boolean {
    if (this.compareMissingItems.length === 0) return false;
    return this.compareMissingItems.every((m) => this.selectedCompareItemIds.has(m.id));
  }

  alternarSelecionarTodosComparacao(event: any) {
    if (event.detail.checked) {
      this.compareMissingItems.forEach((m) => this.selectedCompareItemIds.add(m.id));
    } else {
      this.selectedCompareItemIds.clear();
    }
    this.cdr.detectChanges();
  }

  toggleCompareItemSelection(itemId: string, event: any) {
    if (event.detail.checked) {
      this.selectedCompareItemIds.add(itemId);
    } else {
      this.selectedCompareItemIds.delete(itemId);
    }
    this.cdr.detectChanges();
  }

  toggleCompareItemId(itemId: string) {
    if (this.selectedCompareItemIds.has(itemId)) {
      this.selectedCompareItemIds.delete(itemId);
    } else {
      this.selectedCompareItemIds.add(itemId);
    }
    this.cdr.detectChanges();
  }

  async importarItensSelecionados() {
    if (this.selectedCompareItemIds.size === 0) {
      this.mostrarToast('Selecione ao menos um item para importar.');
      return;
    }

    const itemsToImport = this.compareMissingItems.filter((i) =>
      this.selectedCompareItemIds.has(i.id)
    );

    try {
      const batchToCreate = itemsToImport.map((i) => ({
        list_id: this.listId,
        product_id: i.product_id,
        brand: i.brand || '',
        purchase_quantity: i.purchase_quantity > 0 ? i.purchase_quantity : 1,
        unit_primary: i.unit_primary || 'un',
        conversion_type: i.conversion_type || 'MULTIPLY',
        conversion_factor: i.conversion_factor > 0 ? i.conversion_factor : 1.0,
        unit_secondary: i.unit_secondary || 'un',
        unit_price_primary: i.unit_price_primary || 0,
        price_per_secondary_unit: i.price_per_secondary_unit || 0,
        total_price: i.total_price || 0,
        is_checked: 0,
      }));

      await this.listItemService.createBatch(batchToCreate);

      this.mostrarToast(`${batchToCreate.length} item(ns) importado(s) com sucesso!`);
      this.fecharModalComparar();
      await this.carregarDados();
    } catch (err) {
      console.error('Erro ao importar itens:', err);
      this.mostrarToast('Erro ao importar itens selecionados.');
    }
  }

  // --- Ações de Categoria na Tela Principal da Lista ---

  async removerCategoriaDaLista(group: CategoryGroup, event?: Event) {
    if (event) {
      event.stopPropagation();
    }
    const totalItens = group.items.length;
    if (totalItens === 0) return;

    const alert = await this.alertController.create({
      header: 'Remover Categoria',
      message: `Deseja realmente remover todos os ${totalItens} item(ns) da categoria "${group.categoryName}" desta lista de compras?`,
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        {
          text: 'Remover Todos',
          role: 'destructive',
          handler: () => {
            this.ngZone.run(async () => {
              try {
                const ids = group.items.map((i) => i.id);
                await this.listItemService.deleteBatch(ids);
                this.mostrarToast(`${totalItens} item(ns) da categoria "${group.categoryName}" removidos.`);
                await this.carregarDados();
              } catch (err) {
                console.error('Erro ao remover categoria da lista:', err);
                this.mostrarToast('Erro ao remover itens da categoria.');
              }
            });
          },
        },
      ],
    });
    await alert.present();
  }

  async adicionarProdutosDaCategoriaNaLista(group: CategoryGroup, event?: Event) {
    if (event) {
      event.stopPropagation();
    }
    await this.abrirModalProdutosPorCategoria(group.categoryId, group.categoryName);
  }

  async abrirSeletorAdicionarCategoriaDoCatalogo() {
    const cats = await this.categoryService.getAll();
    if (cats.length === 0) {
      this.mostrarToast('Nenhuma categoria cadastrada no catálogo.');
      return;
    }

    const inputs = cats.map((c, idx) => ({
      name: 'category',
      type: 'radio' as const,
      label: c.name,
      value: c.id,
      checked: idx === 0,
    }));

    const alert = await this.alertController.create({
      header: 'Adicionar Categoria',
      subHeader: 'Selecione a categoria do catálogo para adicionar seus produtos:',
      inputs: inputs,
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        {
          text: 'Continuar',
          handler: (catId) => {
            if (catId) {
              const selectedCat = cats.find((c) => c.id === catId);
              this.ngZone.run(async () => {
                await this.abrirModalProdutosPorCategoria(
                  catId,
                  selectedCat ? selectedCat.name : 'Categoria'
                );
              });
            }
          },
        },
      ],
    });
    await alert.present();
  }

  async abrirModalProdutosPorCategoria(categoryId: string | null, categoryName: string) {
    const allProducts = await this.productService.getAll();
    const existingProductIds = new Set(this.allItems.map((i) => i.product_id));

    const available = allProducts.filter((p) => {
      const matchesCat = categoryId
        ? p.category_id === categoryId
        : (!p.category_id || p.category_name === categoryName);
      return matchesCat && !existingProductIds.has(p.id);
    });

    if (available.length === 0) {
      this.mostrarToast(`Todos os produtos de "${categoryName}" já estão na lista!`);
      return;
    }

    this.categoryAddName = categoryName;
    this.categoryAddAvailableProducts = available;
    // Pré-marca todos os produtos para facilitar adicionar a categoria inteira com 1 clique
    this.selectedCategoryAddProductIds = new Set(available.map((p) => p.id));
    this.isCategoryAddModalOpen = true;
    this.cdr.detectChanges();
  }

  fecharModalProdutosPorCategoria() {
    this.isCategoryAddModalOpen = false;
    this.categoryAddName = '';
    this.categoryAddAvailableProducts = [];
    this.selectedCategoryAddProductIds.clear();
    this.cdr.detectChanges();
  }

  get isAllCategoryAddSelected(): boolean {
    if (this.categoryAddAvailableProducts.length === 0) return false;
    return this.categoryAddAvailableProducts.every((p) =>
      this.selectedCategoryAddProductIds.has(p.id)
    );
  }

  alternarSelecionarTodosCategoriaAdd(event: any) {
    if (event.detail.checked) {
      this.categoryAddAvailableProducts.forEach((p) =>
        this.selectedCategoryAddProductIds.add(p.id)
      );
    } else {
      this.selectedCategoryAddProductIds.clear();
    }
    this.cdr.detectChanges();
  }

  toggleCategoryAddProduct(productId: string, event: any) {
    if (event.detail.checked) {
      this.selectedCategoryAddProductIds.add(productId);
    } else {
      this.selectedCategoryAddProductIds.delete(productId);
    }
    this.cdr.detectChanges();
  }

  toggleCategoryAddProductId(productId: string) {
    if (this.selectedCategoryAddProductIds.has(productId)) {
      this.selectedCategoryAddProductIds.delete(productId);
    } else {
      this.selectedCategoryAddProductIds.add(productId);
    }
    this.cdr.detectChanges();
  }

  async confirmarAdicionarProdutosPorCategoria() {
    if (this.selectedCategoryAddProductIds.size === 0) {
      this.mostrarToast('Selecione pelo menos um produto para adicionar.');
      return;
    }

    const prodsToAdd = this.categoryAddAvailableProducts.filter((p) =>
      this.selectedCategoryAddProductIds.has(p.id)
    );

    try {
      const batch = prodsToAdd.map((p) => ({
        list_id: this.listId,
        product_id: p.id,
        brand: '',
        purchase_quantity: 1,
        unit_primary: p.unit_primary || 'un',
        conversion_type: p.conversion_type || 'MULTIPLY',
        conversion_factor: p.conversion_factor || 1.0,
        unit_secondary: p.unit_secondary || 'un',
        unit_price_primary: 0,
        price_per_secondary_unit: 0,
        total_price: 0,
        is_checked: 0,
      }));

      await this.listItemService.createBatch(batch);
      this.mostrarToast(`${batch.length} produto(s) adicionado(s) à lista!`);
      this.fecharModalProdutosPorCategoria();
      await this.carregarDados();
    } catch (err) {
      console.error('Erro ao adicionar produtos da categoria:', err);
      this.mostrarToast('Erro ao adicionar produtos.');
    }
  }

  private async mostrarToast(mensagem: string) {
    const toast = await this.toastController.create({
      message: mensagem,
      duration: 2000,
      position: 'bottom',
    });
    await toast.present();
  }
}
