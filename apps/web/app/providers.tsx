"use client"

import { useState } from "react"
import { QueryClient, QueryClientProvider, QueryCache } from "@tanstack/react-query"
import { ThemeProvider } from "next-themes"

/** TanStack Query (server state) + theme system providers. */
export function Providers({ nonce, children }: { nonce?: string; children: React.ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        queryCache: new QueryCache({
          onError: (error, query) => {
            console.error(`[query] ${String(query.queryKey[0])} failed:`, error)
          },
        }),
        defaultOptions: {
          queries: { refetchOnWindowFocus: false, retry: 1, staleTime: 30_000 },
        },
      }),
  )
  return (
    // The theme is applied by an inline script before the first paint, which needs the nonce.
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem nonce={nonce}>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </ThemeProvider>
  )
}
