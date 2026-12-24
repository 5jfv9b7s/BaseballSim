/** R3架空球団の入力。名前・色・リーグをここで編集する。実在球団のデータではない。 */
export const pennantClubs = [
  { clubId: 'club-a', name: '星原フォックス', color: '#315d9c', leagueId: 'east' },
  { clubId: 'club-h', name: '青凪ハーバーズ', color: '#147c79', leagueId: 'east' },
  { clubId: 'kohaku', name: '湖白スワンズ', color: '#805c9d', leagueId: 'east' },
  { clubId: 'asagiri', name: '朝霧フォックス', color: '#bc7137', leagueId: 'east' },
  { clubId: 'minato', name: '湊ブルーウェーブ', color: '#1c7197', leagueId: 'east' },
  { clubId: 'yamato', name: '大和ブレイヴス', color: '#a33650', leagueId: 'east' },
  { clubId: 'hokuto', name: '北斗ベアーズ', color: '#68722a', leagueId: 'west' },
  { clubId: 'sakura', name: '桜ヶ丘イーグルス', color: '#ae425f', leagueId: 'west' },
  { clubId: 'nishino', name: '西野タイガース', color: '#9c7421', leagueId: 'west' },
  { clubId: 'seiran', name: '青嵐ドラゴンズ', color: '#345eaa', leagueId: 'west' },
  { clubId: 'nanpu', name: '南風ファルコンズ', color: '#9b6232', leagueId: 'west' },
  { clubId: 'takamine', name: '高嶺スターズ', color: '#76599b', leagueId: 'west' },
] as const;
export const leagueLabels = { east: '東リーグ', west: '西リーグ' };
