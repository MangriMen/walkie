// The glasses page: a header container and a body container for the messages, plus the menu.
import {
  type EvenAppBridge,
  TextContainerProperty,
  CreateStartUpPageContainer,
  RebuildPageContainer,
  MenuContainerProperty,
  MenuItemProperty,
} from '@evenrealities/even_hub_sdk'

import { PAD } from './rows'

// --- types ---

export type MenuItem = { id: number; name: string }

// --- constants ---

// Two text containers (checked on the glasses: a write into the header does not move the scrolled body):
//   2 "head": 576x36, one line, never scrolls, shows the status and where in the history the reader is;
//   1 "transcript": 576x252 below it, takes the swipes, shows the messages.
export const BODY = { containerID: 1, containerName: 'transcript' } as const
export const HEAD = { containerID: 2, containerName: 'head' } as const
const SCREEN_W = 576
const SCREEN_H = 288
const HEAD_H = 36
const BORDER_COLOR = 5 // the border itself is off (borderWidth 0)

// --- the page ---

/** The two containers and the menu the glasses raise on tap then long press (SDK 0.0.14+; older Even apps ignore it). */
function pageOf(head: string, menu: MenuItem[]) {
  const box = {
    xPosition: 0,
    width: SCREEN_W,
    borderWidth: 0,
    borderColor: BORDER_COLOR,
    paddingLength: PAD,
  }

  return {
    containerTotalNum: 2,
    textObject: [
      new TextContainerProperty({
        ...box,
        ...BODY,
        yPosition: HEAD_H,
        height: SCREEN_H - HEAD_H,
        content: ' ',
        isEventCapture: 1,
      }),
      new TextContainerProperty({
        ...box,
        ...HEAD,
        yPosition: 0,
        height: HEAD_H,
        content: head,
        isEventCapture: 0,
      }),
    ],
    menuObject: new MenuContainerProperty({
      menuItems: menu.map(m => new MenuItemProperty({ itemID: m.id, itemName: m.name })),
    }),
  }
}

/** Creates the page with `head` on it. false = the glasses page could not be created. */
export async function createPage(
  bridge: EvenAppBridge,
  head: string,
  menu: MenuItem[],
): Promise<boolean> {
  const page = pageOf(head, menu)
  let created: number

  try {
    created = await bridge.createStartUpPageContainer(new CreateStartUpPageContainer(page))
  } catch (err) {
    console.error('createStartUpPageContainer failed:', err)

    return false
  }

  if (created === 0) {
    return true
  }

  // The startup page can only be created once per app session; after a page reload (dev server HMR,
  // WebView restart) the host still holds it and rejects a second create. Rebuild instead.
  console.warn(`createStartUpPageContainer returned ${created}, rebuilding`)
  const ok = await bridge.rebuildPageContainer(new RebuildPageContainer(page)).catch(() => false)

  if (!ok) {
    console.error(`Cannot create glasses page (create=${created}, rebuild failed)`)
  }

  return !!ok
}

/** Builds the page again (e.g. with the menu in another language). The containers start empty but for `head`. */
export async function rebuildPage(
  bridge: EvenAppBridge,
  head: string,
  menu: MenuItem[],
): Promise<boolean> {
  return !!(await bridge.rebuildPageContainer(new RebuildPageContainer(pageOf(head, menu))))
}
