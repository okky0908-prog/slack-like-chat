import { Navigate, useLocation } from 'react-router'

/**
 * 開いたら、別の場所へ移る（履歴は残さない）。
 * Navigate は、描かれたときの1回しか移らない。移っている途中に、もう一度この URL へ移されると（退出の応答と知らせが重なったとき など）、
 * 白い画面のまま止まるので、移されるたびに描き直して、もう一度移る
 */
export function Redirect({ to }: { to: string }) {
  const { key } = useLocation()
  return <Navigate key={key} to={to} replace />
}
