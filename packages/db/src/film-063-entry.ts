/** Roadmap 063: private long-film import into the 047 admin preview. Never publishes. */
export {
  FILM_063_IMPORT_KIND,
  FILM_063_IMPORT_MANIFEST,
  FILM_063_MAX_BYTES,
  FILM_063_MAX_MS,
  FILM_063_MIN_MS,
  FILM_063_VARIANTS,
  film063JobId,
  film063Title,
  findFilm063,
  registerFilm063,
} from './film-063.js';
export type { Film063Variant } from './film-063.js';
export { openDatabase } from './client.js';
