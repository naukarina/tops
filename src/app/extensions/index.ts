import { AppExtension } from '../core/extension-points/extension.model';
import { atsExtension } from './ats/ats.extension';

/**
 * Every optional extension in this build. Registered in app.config.ts and
 * mounted in app.routes.ts (the only core files allowed to import from here);
 * each one is only active for companies that enable it.
 */
export const ALL_EXTENSIONS: AppExtension[] = [atsExtension];
