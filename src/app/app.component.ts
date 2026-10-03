import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { IonicModule } from '@ionic/angular';
import { addIcons } from 'ionicons';
import {
  cartOutline,
  cubeOutline,
  pricetagOutline,
  settingsOutline,
} from 'ionicons/icons';
import { StorageService } from './core/services/storage.service';
import { MigrationService } from './core/services/migration.service';
import { VersionCheckService } from './core/services/version-check.service';
import { FileIntentService } from './core/services/file-intent.service';

@Component({
  selector: 'app-root',
  templateUrl: 'app.component.html',
  styleUrls: ['app.component.scss'],
  standalone: true,
  imports: [CommonModule, IonicModule, RouterModule],
})
export class AppComponent implements OnInit {
  constructor(
    private storageService: StorageService,
    private migrationService: MigrationService,
    private versionCheckService: VersionCheckService,
    private fileIntentService: FileIntentService
  ) {
    addIcons({
      cartOutline,
      cubeOutline,
      pricetagOutline,
      settingsOutline,
    });
  }

  async ngOnInit() {
    try {
      await this.storageService.init();
      (window as any).storage = this.storageService;
      (window as any).storageService = this.storageService;
      await this.migrationService.checkAndMigrate();
      await this.migrationService.cleanupAndDeduplicate();
      this.versionCheckService.checkVersion();
      this.fileIntentService.init();
    } catch (err) {
      console.warn('[AppComponent] Inicialização do storage ou migração:', err);
    }
  }
}
