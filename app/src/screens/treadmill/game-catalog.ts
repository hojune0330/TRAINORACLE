/** Entry copy describes the shipped rules, not planned multiplayer features. */
export type LoungePlay = 'solo' | 'friends'
export const GAME_CATALOG = [
  { id: 'tour', name: '러닝 투어', category: '달리기', goal: '장애물을 넘고 도시를 완주해요',
    solo: '도시마다 90초', short: ['꾹 눌러 달리기', '위로 쓸어 점프, 두 번 눌러 대시'], friends: false, outcome: '세 구간 완주 시 다음 도시가 열려요.',
    rules: ['손을 떼면 에너지가 차지만 뒤로 밀려요.', '뒤로 떨어지면 도전이 끝나요.', '구간마다 강화 하나를 골라요. 덜 부딪힐수록 별이 늘어요.'],
    art: 'seoul-v1/shoe.webp', extra: 'seoul-v1/tower.webp' },
  { id: 'push', name: '밀어내기', category: '대결', goal: '대시로 상대를 트랙 밖으로!',
    solo: '90초 × 2라운드', short: ['꾹 눌러 달리기, 두 번 눌러 밀치기', '위로 쓸어 점프'], friends: true, outcome: '더 많이 밀어내면 이겨요. 동점이면 덜 떨어진 쪽이 이겨요.',
    rules: ['상대가 가까울 때 밀치세요.', '점프로 장애물과 상대의 공격을 피하세요.', '떨어져도 2초 뒤 돌아와요. 시간 안에 계속 대결해요.'],
    art: 'run-party-v3/track-island.webp', extra: 'image-library-v1/fx/fx-hit-burst.webp' },
  { id: 'survival', name: '장애물 생존', category: '회피', goal: '연속 장애물을 넘고 끝까지 버텨요',
    solo: '90초 × 2라운드', short: ['꾹 눌러 달리기', '위로 쓸어 점프, 두 번 눌러 대시'], friends: true, outcome: '덜 떨어지면 이겨요. 동점이면 점프로 더 많이 피한 쪽이 이겨요.',
    rules: ['대시해도 서로 밀리지 않아요.', '떨어져도 2초 뒤 다시 출발해요.'],
    art: 'image-library-v1/world/world-jump-hurdle.webp', extra: 'image-library-v1/world/world-bounce-pad.webp' },
  { id: 'defense', name: '타워 디펜스', category: '전략', goal: '타워를 배치해 몰려오는 적을 막아요',
    solo: '6웨이브', short: ['지점을 눌러 타워 건설', '웨이브 시작 시 자동 공격'], friends: false, outcome: '기지 체력을 지키며 6웨이브 방어',
    rules: ['번호가 있는 지점에 연사탑, 포격탑, 냉각탑을 지어요.', '처치 골드로 타워를 강화해요.', '기지 체력 0이면 끝나요. 웨이브 사이에 저장하고 나갈 수 있어요.'],
    art: 'image-library-v1/defense/td-cannon-tower.webp', extra: 'image-library-v1/defense/td-enemy-scout.webp' },
] as const
export type LoungeGameId = typeof GAME_CATALOG[number]['id']
export const loungeGame = (id: LoungeGameId) => GAME_CATALOG.find(game => game.id === id)!
