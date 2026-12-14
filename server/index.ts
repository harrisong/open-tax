import path from 'node:path';
import { createApp } from './app';
import { Store } from './store';

const port = Number(process.env.PORT || 4310);
const store = new Store(path.resolve(process.env.OPENTAX_DATA_DIR || 'data'));
createApp(store).listen(port, '127.0.0.1', () => console.log(`OpenTax local API: http://127.0.0.1:${port} — live e-filing disabled`));
