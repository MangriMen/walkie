/** A message as the feed shows it (decrypted). Produced by the relay client, consumed by the feed and the glasses. */
export interface RelayMsg {
  id: number
  uid: number
  name: string
  text: string
  ts: number
  cid?: number
}
