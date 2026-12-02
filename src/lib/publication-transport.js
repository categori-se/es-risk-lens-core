// Anonymous publication reads never use a notebook editor's credentials.
import {validateDevelopmentApiBase} from './development-api.js';
export function publicationApiBase(value = "", origin = globalThis.location?.origin) {
  try {return validateDevelopmentApiBase(new URL(value || origin, origin).href, {origin});}
  catch {throw new Error("The publication API origin is not configured.");}
}
