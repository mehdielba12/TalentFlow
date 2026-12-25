import { UI } from '../ui/components';
import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../core/api';
import { TalentFlowState } from '../core/state';
import { Icon } from '../core/icon';
import { Scene } from '../ui/scene';
@Component({
  selector: 'tf-login',
  imports: [...UI, CommonModule, FormsModule, Icon, Scene],
  templateUrl: './login.html',
  styleUrls: ['../../styles/auth-experience.css', '../../styles/auth-depth.css'],
})
export class LoginPage implements OnInit {
  readonly s = inject(TalentFlowState);
  private readonly api = inject(ApiService);
  readonly demo = signal(false);
  showPassword = false;
  async ngOnInit() {
    try {
      this.demo.set((await this.api.request<{ enabled: boolean }>('/demo')).enabled);
    } catch {
      // The sign-in form stays usable without the demo.
    }
  }
}
