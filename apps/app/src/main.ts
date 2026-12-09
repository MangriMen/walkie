// The entry point: the log, then the start of the app (see app/bootstrap.ts).
import { bootstrap } from '@/app/bootstrap'
import { installLog } from '@/shared/log'

installLog(__APP_VERSION__)

await bootstrap(document.querySelector<HTMLElement>('#app')!)
