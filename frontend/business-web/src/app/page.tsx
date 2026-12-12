// Home (PP1 placeholder). PP1b adds sign-in and the organization picker; PP2 the shell.
import { getTranslator } from '@/lib/i18n/dictionary';
import { requestLocale } from '@/server/request-locale';

export default async function Home() {
  const t = getTranslator(await requestLocale());
  return (
    <main id="main">
      <h1>{t('web.app.home.title')}</h1>
      <p>{t('web.app.home.text')}</p>
    </main>
  );
}
