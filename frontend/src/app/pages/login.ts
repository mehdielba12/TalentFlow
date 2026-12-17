import { UI } from '../ui/components';
import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TalentFlowState } from '../core/state';
import { Icon } from '../core/icon';
import { Scene } from '../ui/scene';
@Component({
  selector: 'tf-login',
  imports: [...UI, CommonModule, FormsModule, Icon, Scene],
  templateUrl: './login.html',
  styleUrls: ['../../styles/auth-experience.css', '../../styles/auth-depth.css'],
})
export class LoginPage {
  readonly s = inject(TalentFlowState);
  showPassword = false;
}
