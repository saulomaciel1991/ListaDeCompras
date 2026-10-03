import { Injectable } from '@angular/core';
import { AlertController } from '@ionic/angular';
import { environment } from '../../../environments/environment';

export interface AppVersionConfig {
  min_version_code: number;
  latest_version_code: number;
  latest_version_name: string;
  force_update: boolean;
  expiration_date?: string; // Permite prorrogar remotamente a data de expiração se necessário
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

  // Data limite máxima de validade desta versão Beta (Time-Bomb offline)
  // Após essa data, o app trava mesmo em modo avião / 100% offline
  readonly BETA_EXPIRATION_DATE = new Date('2026-12-31T23:59:59');

  readonly DEFAULT_STORE_URL =
    'https://play.google.com/store/apps/details?id=br.com.ionic.listadecompras';

  constructor(private alertController: AlertController) {}

  /**
   * Executa a verificação completa:
   * 1. Time-Bomb local offline (trava imediata se a data já expirou)
   * 2. Kill Switch remoto online (permite antecipar bloqueio ou exibir novidades)
   */
  async checkVersion(remoteUrl?: string): Promise<void> {
    // 1. Verificação Imediata Local: Time-Bomb (funciona mesmo 100% offline)
    const isExpiredLocally = await this.checkLocalTimeBomb();
    if (isExpiredLocally) {
      return; // Já bloqueou pelo time-bomb, não avança para requisições de rede
    }

    // 2. Verificação Remota: Kill Switch sob demanda (quando online)
    await this.checkRemoteVersion(remoteUrl);
  }

  /**
   * Checagem de Time-Bomb local baseada no calendário do dispositivo (funciona offline)
   */
  async checkLocalTimeBomb(): Promise<boolean> {
    const now = new Date();
    if (now > this.BETA_EXPIRATION_DATE) {
      const dataFormatada = this.BETA_EXPIRATION_DATE.toLocaleDateString('pt-BR');
      const alert = await this.alertController.create({
        header: 'Período de Testes Encerrado',
        subHeader: `Versão ${this.CURRENT_VERSION_NAME} (Beta)`,
        message: `A validade desta versão preliminar de testes expirou em ${dataFormatada}. Por favor, atualize ou baixe a versão oficial na Google Play Store para continuar utilizando seus dados com segurança.`,
        backdropDismiss: false,
        buttons: [
          {
            text: 'Ir para a Play Store',
            handler: () => {
              window.open(this.DEFAULT_STORE_URL, '_system');
              return false; // Mantém o alerta na tela, impedindo o uso da versão expirada
            },
          },
        ],
      });
      await alert.present();
      return true;
    }
    return false;
  }

  /**
   * Consulta a configuração de versão remota de forma tolerante a falhas (respeitando Local-First)
   */
  async checkRemoteVersion(remoteUrl?: string): Promise<void> {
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
    const storeUrl = config.store_url || this.DEFAULT_STORE_URL;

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
