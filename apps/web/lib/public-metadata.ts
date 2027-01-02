import type { Metadata } from "next"

export const PRODUCT = "Unsealed CRM"

/**
 * For the pages that visitors and search engines are meant to find. The
 * picture is only here and not in the root layout, so that a link to
 * somebody's booking page or customer portal does not advertise us.
 */
export function publicMetadata(page: {
  title: string
  description: string
  path: string
  /** The title is complete; do not append the product's name. */
  wholeTitle?: boolean
}): Metadata {
  return {
    title: page.wholeTitle ? { absolute: page.title } : page.title,
    description: page.description,
    alternates: { canonical: page.path },
    openGraph: {
      type: "website",
      siteName: PRODUCT,
      title: page.title,
      description: page.description,
      url: page.path,
      images: [
        {
          url: "/brand/social-preview.png",
          width: 1200,
          height: 630,
          alt: "Unsealed CRM. The AI-native CRM, fully hosted.",
        },
      ],
    },
    twitter: { card: "summary_large_image" },
  }
}

/** For pages that only the people with the link, or with an account, should find. */
export const NOT_INDEXED: Metadata["robots"] = { index: false, follow: false }
