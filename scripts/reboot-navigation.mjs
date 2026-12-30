// 新版の5系統メニュー。ホーム以外の画面から日程を開く場合はホームに戻る。
export async function openMenu(page, name) {
  const main = page.getByRole('navigation', { name: 'メインメニュー' });
  const top = (label) => main.getByRole('button', { name: label, exact: true }).first().click();
  const paths = {
    日程: ['ホーム', '日程・試合詳細'],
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
