// Lets node's test runner import the route handlers, which leave file endings out as Next.js does:
//   node --import ./scripts/test-loader.mjs --experimental-strip-types --test app/api/routes.test.ts
import { registerHooks } from 'node:module';
import { extname } from 'node:path';

registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.includes('/node_modules/')) return next(specifier, context);
    if (specifier === 'next/server') return next('next/server.js', context);
    if (/^\.\.?\//.test(specifier) && !extname(specifier)) return next(`${specifier}.ts`, context);
    return next(specifier, context);
  },
});
