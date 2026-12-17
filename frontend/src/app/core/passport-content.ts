import { Component, input } from '@angular/core';
import { PassportContent } from './passport-models';
import { Icon } from './icon';

@Component({
  selector: 'tf-passport-content',
  imports: [Icon],
  styleUrl: '../../styles/passport-content.css',
  template: ` <div class="passport-content">
    <p class="passport-declaration">
      <tf-icon name="info" />Informations déclarées par le candidat. Les liens et exemples sont à
      examiner lors des échanges.
    </p>
    @if (content().introduction) {
      <p class="preserve-lines passport-introduction">{{ content().introduction }}</p>
    }
    @if (content().skills.length) {
      <div class="passport-skills" aria-label="Compétences partagées">
        @for (skill of content().skills; track skill) {
          <span>{{ skill }}</span>
        }
      </div>
    }
    <div class="passport-projects">
      @for (project of content().projects; track project.id) {
        <article class="passport-project" [attr.data-project-id]="project.id">
          <div class="passport-project-title">
            <span class="passport-project-mark"><tf-icon name="briefcase" /></span>
            <h4>{{ project.title }}</h4>
          </div>
          @if (project.skills.length) {
            <div class="passport-skills">
              @for (skill of project.skills; track skill) {
                <span>{{ skill }}</span>
              }
            </div>
          }
          <dl>
            <div>
              <dt>Le contexte</dt>
              <dd class="preserve-lines">{{ project.context }}</dd>
            </div>
            <div>
              <dt>Ma contribution</dt>
              <dd class="preserve-lines">{{ project.contribution }}</dd>
            </div>
            @if (project.result) {
              <div>
                <dt>Le résultat / ce que j’ai appris</dt>
                <dd class="preserve-lines">{{ project.result }}</dd>
              </div>
            }
          </dl>
          @if (project.links.length) {
            <ul class="passport-links" aria-label="Liens fournis par le candidat">
              @for (link of project.links; track $index) {
                <li>
                  <a [href]="link.url" target="_blank" rel="noopener noreferrer"
                    ><tf-icon name="external" />{{ link.label
                    }}<span class="passport-new-tab"> · nouvel onglet</span></a
                  >
                </li>
              }
            </ul>
          }
        </article>
      }
    </div>
  </div>`,
})
export class PassportContentView {
  content = input.required<PassportContent>();
}
