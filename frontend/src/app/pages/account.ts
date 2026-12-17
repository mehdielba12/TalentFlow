import { UI } from '../ui/components';
import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TalentFlowState } from '../core/state';
import { Icon } from '../core/icon';
import { Scene } from '../ui/scene';
@Component({
  selector: 'tf-account',
  imports: [...UI, CommonModule, FormsModule, Icon, Scene],
  templateUrl: './account.html',
  styleUrls: ['../../styles/auth-experience.css', '../../styles/auth-depth.css'],
})
export class AccountPage {
  readonly s = inject(TalentFlowState);
  showPassword = false;
  showConfirmation = false;
}
