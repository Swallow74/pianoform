export async function resolve(specifier, context, next) {
  if (/^\.{1,2}\//.test(specifier) && specifier.includes('?')) specifier = specifier.slice(0, specifier.indexOf('?'));
  return next(specifier, context);
}
