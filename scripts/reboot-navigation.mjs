// 日程はホームの日付または各画面共通のショートカットから直接開く。
export async function openMenu(page, name) {
  if (name === '日程') {
    await page.getByRole('button', { name, exact: true }).click();
    return;
  }
  const main = page.getByRole('navigation', { name: 'メインメニュー' });
  const top = (label) => main.getByRole('button', { name: label, exact: true }).first().click();
  const paths = {
    年間行事: ['ホーム', '年間行事'],
    編成: ['編成', '野手オーダー'],
    選手: ['チーム', '選手一覧'],
    補強: ['チーム', 'トレード'],
    セーブ: ['システム', 'セーブ・ロード'],
  };
  const [parent, item] = paths[name] ?? [name];
  if (parent === 'ホーム') {
    if (!(await page.locator('.rh-home').count())) await top('ホーム');
    await page.locator('.rh-home').waitFor();
    if (!item) return;
  }
  await top(parent);
  if (item)
    await page.locator('.choice-board').getByRole('button', { name: item, exact: true }).click();
}
