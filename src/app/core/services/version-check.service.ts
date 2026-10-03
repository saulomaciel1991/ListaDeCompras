import { Injectable } from '@angular/core';
import { AlertController } from '@ionic/angular';
import { environment } from '../../../environments/environment';

export interface AppVersionConfig {
  min_version_code: number;
  latest_version_code: number;
  latest_version_name: string;
  force_update: boolean;
  title?: string;
  message?: string;
  store_url?: string;
}

@Injectable({
  providedIn: 'root',
})
export class VersionCheckService {
  // Código de versão atual da aplicação (sincronizado com o versionCode do Android)
  readonly CURRENT_VERSION_CODE = 1;
  readonly CURRENT_VERSION_NAME = '1.0.0';

  constructor(private alertController: AlertController) {}

  /**
   * Consulta a configuração de versão remota de forma tolerante a falhas (respeitando Local-First)
   */
  async checkVersion(remoteUrl?: string): Promise<void> {
    const url = remoteUrl || (environment as any).versionCheckUrl;
    if (!url) {
      return;
    }

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3000); // 3 segundos timeout

      const response = await fetch(url, {
        signal: controller.signal,
        cache: 'no-store',
      });
      clearTimeout(timeoutId);

      if (!response.ok) {
        return;
      }

      const config: AppVersionConfig = await response.json();
      await this.handleVersionConfig(config);
    } catch (err) {
      // Se estiver offline ou sem conexão, o app segue funcionando normalmente offline
      console.log('[VersionCheckService] Consulta de versão remota ignorada (offline ou indisponível):', err);
    }
  }

  private async handleVersionConfig(config: AppVersionConfig): Promise<void> {
    const storeUrl =
      config.store_url || 'https://play.google.com/store/apps/details?id=br.com.ionic.listadecompras';

    // 1. Atualização Forçada (Kill Switch / Versão descontinuada para Freemium)
    if (config.force_update && this.CURRENT_VERSION_CODE < config.min_version_code) {
      const alert = await this.alertController.create({
        header: config.title || 'Atualização Obrigatória',
        message:
          config.message ||
          'Esta versão do aplicativo foi descontinuada. Por favor, atualize na Play Store para continuar utilizando seus dados com segurança.',
        backdropDismiss: false,
        buttons: [
          {
            text: 'Atualizar na Play Store',
            handler: () => {
              window.open(storeUrl, '_system');
              return false; // Mantém o alerta na tela, impedindo uso da versão descontinuada
            },
          },
        ],
      });
      await alert.present();
      return;
    }

    // 2. Atualização Recomendada (Opcional, com botão Mais Tarde)
    if (this.CURRENT_VERSION_CODE < config.latest_version_code) {
      const alert = await this.alertController.create({
        header: config.title || 'Nova Versão Disponível',
        message:
          config.message ||
          `Uma nova versão (${config.latest_version_name}) está disponível na Play Store com novidades e melhorias. Deseja atualizar agora?`,
        buttons: [
          {
            text: 'Mais tarde',
            role: 'cancel',
          },
          {
            text: 'Atualizar',
            handler: () => {
              window.open(storeUrl, '_system');
            },
          },
        ],
      });
      await alert.present();
    }
  }
}
