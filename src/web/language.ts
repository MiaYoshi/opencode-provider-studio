import { createContext, useContext } from "react"
export const Language = createContext(false)
export function useText() {
  const en = useContext(Language)
  return (zh: string, english: string) => (en ? english : zh)
}
