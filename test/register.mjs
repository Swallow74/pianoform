// I moduli si importano con ?v=NN per la cache-busting del browser; node non conosce
// gli URL con query string: questo mini-loader la rimuove prima di risolvere.
import { register } from 'node:module';
register('./loader.mjs', import.meta.url);
