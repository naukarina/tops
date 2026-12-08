import { CanDeactivateFn } from '@angular/router';

/** A page that can hold changes the user has not saved yet. */
export interface HasUnsavedChanges {
  /** True while there is something to lose by leaving the page. */
  hasUnsavedChanges: boolean;
}

export const UNSAVED_CHANGES_MESSAGE = 'You have unsaved changes. Leave this page and lose them?';

/** Asks before leaving a page with unsaved changes (in-app navigation; see the page for reload/close). */
export const unsavedChangesGuard: CanDeactivateFn<HasUnsavedChanges> = (component) =>
  !component?.hasUnsavedChanges || confirm(UNSAVED_CHANGES_MESSAGE);
