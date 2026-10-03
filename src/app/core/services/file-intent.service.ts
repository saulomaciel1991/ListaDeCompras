import { Injectable, NgZone } from '@angular/core';
import { Router } from '@angular/router';
import { AlertController, ToastController } from '@ionic/angular';
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Filesystem, Encoding } from '@capacitor/filesystem';
import { JsonBackupService } from './json-backup.service';
import { StorageService } from './storage.service';

@Injectable({
  providedIn: 'root',
})
export class FileIntentService {
  private isInitialized = false;

  constructor(
    private jsonBackupService: JsonBackupService,
    private storageService: StorageService,
    private alertController: AlertController,
    private toastController: ToastController,
    private router: Router,
    private ngZone: NgZone
  ) {}

  /**
   * Inicializa os ouvintes nativos para captura de arquivos .json
   */
  async init(): Promise<void> {
    if (this.isInitialized || !Capacitor.isNativePlatform()) {
      return;
    }
    this.isInitialized = true;

    try {
      // 1. Trata abertura a partir do app fechado (Cold Start)
      const launchUrl = await App.getLaunchUrl();
      if (launchUrl && launchUrl.url) {
        this.ngZone.run(() => this.handleOpenUrl(launchUrl.url));
      }

      // 2. Trata abertura com o app já em segundo plano / aberto
      App.addListener('appUrlOpen', (event) => {
        if (event && event.url) {
          this.ngZone.run(() => this.handleOpenUrl(event.url));
        }
      });
    } catch (err) {
      console.warn('[FileIntentService] Erro ao registrar ouvintes de URL:', err);
    }
  }

  /**
   * Processa a URI recebida do sistema operacional
   */
  async handleOpenUrl(url: string): Promise<void> {
    if (!url) {
      return;
    }

    try {
      console.log('[FileIntentService] Recebida URI para abertura:', url);
      let content = '';

      // Tenta ler o arquivo diretamente pelo caminho/content URI
      const fileResult = await Filesystem.readFile({
        path: url,
        encoding: Encoding.UTF8,
      });

      if (typeof fileResult.data === 'string') {
        content = fileResult.data;
      } else {
        // Fallback caso venha em formato binário / base64
        content = atob(fileResult.data as any);
      }

      if (!content || content.trim() === '') {
        throw new Error('O arquivo está vazio.');
      }

      // Validação rápida do formato JSON
      let parsed: any;
      try {
        parsed = JSON.parse(content);
      } catch {
        throw new Error('O arquivo selecionado não contém um formato JSON válido.');
      }

      await this.exibirDialogoConfirmacao(content, parsed);
    } catch (err: any) {
      console.error('[FileIntentService] Falha ao ler arquivo .json recebido:', err);
      const toast = await this.toastController.create({
        message: err.message || 'Não foi possível ler o arquivo selecionado.',
        duration: 3500,
        color: 'danger',
        position: 'top',
      });
      await toast.present();
    }
  }

  private async exibirDialogoConfirmacao(jsonContent: string, parsed: any): Promise<void> {
    const isFullBackup = parsed.app === 'ListaDeCompras' && parsed.version === 1;
    const isLegacyArray = Array.isArray(parsed);

    if (!isFullBackup && !isLegacyArray) {
      const toast = await this.toastController.create({
        message: 'O arquivo .json não corresponde a um backup ou lista compatível.',
        duration: 4000,
        color: 'warning',
        position: 'top',
      });
      await toast.present();
      return;
    }

    const subheader = isFullBackup
      ? `Backup Completo (${parsed.lists?.length || 0} listas, ${parsed.products?.length || 0} produtos)`
      : `Lista de Compras Legada (${parsed.length} itens)`;

    const alert = await this.alertController.create({
      header: 'Importar Arquivo .json',
      subHeader: subheader,
      message: 'Deseja importar os dados deste arquivo para o seu aplicativo agora?',
      buttons: [
        {
          text: 'Cancelar',
          role: 'cancel',
        },
        {
          text: 'Importar Dados',
          handler: () => {
            this.executarImportacao(jsonContent);
          },
        },
      ],
    });

    await alert.present();
  }

  private async executarImportacao(jsonContent: string): Promise<void> {
    try {
      const result = await this.jsonBackupService.importData(jsonContent);
      this.storageService.notifyChange('*');

      const toast = await this.toastController.create({
        message: result.message || 'Dados importados com sucesso!',
        duration: 4000,
        color: 'success',
        position: 'top',
      });
      await toast.present();

      this.router.navigate(['/lists']);
    } catch (error: any) {
      console.error('[FileIntentService] Erro ao executar importação:', error);
      const toast = await this.toastController.create({
        message: error?.message || 'Falha ao processar dados do arquivo.',
        duration: 4000,
        color: 'danger',
        position: 'top',
      });
      await toast.present();
    }
  }
}
