import { TfLogo } from './depth';
import { Component, inject } from '@angular/core';
import { TalentFlowState } from '../core/state';
import { Icon } from '../core/icon';
import { TfAvatar } from './components';
@Component({
  selector: 'tf-sidebar',
  imports: [Icon, TfAvatar, TfLogo],
  templateUrl: './sidebar.html',
})
export class Sidebar {
  readonly s = inject(TalentFlowState);
}
