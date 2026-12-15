import 'dotenv/config';
import { app } from './app.js';
import { env } from './config/env.js';

app.listen(env.PORT, () => {
  console.info('Schoovanta API listening on port ' + env.PORT);
});
