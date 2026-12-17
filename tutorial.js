export const lessons = [
  ['Draw and navigate', [
    ['Desktop','Left drag draws. Hold the middle mouse button and drag anywhere on the canvas to pan. Right-click a visible pixel to pick its color. Both shortcuts keep your current tool selected. Scroll to zoom around the pointer.'],
    ['iPad','Draw with Apple Pencil. Drag with one finger to pan or pinch with two to zoom. The eyedropper works with Pencil. Open the sidebar for the palette and optional pressure.'],
    ['Draw','Use Pencil (B), Eraser (E), Fill (G), Eyedropper (I), or straight Line (L). The sidebar sets ink and size. Pan (H) is also available as a tool.']
  ]],
  ['Layers and selections', [
    ['Layers','Use the plus to add a layer. The eye controls visibility. Arrows reorder layers. Protect a layer with the lock, or adjust its opacity.'],
    ['Select and move','Drag a box with Select (M). Choose Move (V) and drag to move those pixels. Escape or choosing Select again clears the selection. Cut selection to layer separates a part in the same position.'],
    ['History','Use Ctrl or Command + Z to undo and Ctrl or Command + Shift + Z to redo. Use the curved arrows on touch.']
  ]],
  ['Animation and rigging', [
    ['Frames','The plus adds a blank frame. Duplicate gives you independent cels. The chain shares existing cels. Timing changes frame duration, unlinks a cel, or deletes the frame. The onion shows the previous frame.'],
    ['Set pivots','Separate character parts onto layers. Open the rig menu and set the Parent. Use the pivot mode to position that layer’s joint with the mouse or Pencil.'],
    ['Pose','In pose mode, drag with the mouse or Pencil around the crosshair to rotate the selected part. The rotation is keyed on the current frame. Select another frame and key another pose. Play to preview. A parent rotates its attached children.'],
    ['Bake and export','Bake an editable copy to keep your rig and obtain separate raster cels. Export a transparent PNG of the current frame or a horizontal sprite sheet. PNG export keeps the palette order when all visible colors match your swatches and their opacity levels fit in 256 entries. Otherwise the file uses full color.']
  ]],
  ['3D to pixels', [
    ['Open and orbit','Use the cube icon to open the 3D workspace. Open a self-contained GLB with embedded textures. Drag the preview to orbit. Zoom and key light adjust the model in the frame.'],
    ['Capture editable pixels','Set width and height in pixels. Use the studio palette if you want fixed colors. Choose New layer for a matching canvas size or New canvas for a different size.'],
    ['Capture animation','Choose an embedded clip and scrub Time. New animated canvas samples the clip into editable frames. Save a copy of the current canvas before replacing it. Keep the GLB separately.']
  ]],
  ['Files and recovery', [
    ['Save and open','Use Save Project to keep a portable .pixel file with layers, frame timing, and rig keys. On iPad, choose Save to Files in the share sheet when available, or look in Downloads. Use Open to reopen the project. Local autosave also holds the current drawing and recent recovery revisions.'],
    ['Precision pixels','Tap the pixel-and-arrow button next to Open and choose a sprite. Grid scale starts at the automatic estimate. Slide to see the result live or enter exact dimensions. Increase dimensions to retain tiny details or decrease to combine fragments. Keep scenery intact with Keep. For a sprite on a plain backdrop choose Remove flat background. Check the preview for lost edges. Choose a fixed palette to preview and import its swatches, or choose Custom and paste six-digit hex colors separated by commas or spaces. With Automatic, color limit 0 keeps sampled colors. Try 16–32 to smooth color noise. The checkmark creates a new editable canvas.'],
    ['Recover a pixel grid','Open a PNG, JPEG or WebP, choose Recover grid, and adjust cell sizes and offsets against the preview. Palette mapping in the sidebar uses the closest palette colors.'],
    ['Install and update','On iPad, open the preview in Safari and use Share → Add to Home Screen. Turn on Open as Web App if offered. Open Michi from its kitten icon. When an update icon appears, wait for the local save and tap it. Use a .pixel copy to move artwork between devices.'],
    ['Report a bug','Tell us your device, iPadOS version, what you tapped or drew, and what you expected to happen. A screenshot or disposable sample project is helpful.'],
    ['Appearance','The gear sets the light, dark or system theme and interface size. Canvas zoom is separate.']
  ]]
]

export function openTutorial(dialog, icon) {
  const tabs = dialog.querySelector('nav')
  const article = dialog.querySelector('article')
  tabs.replaceChildren()
  function show(index) {
    Array.from(tabs.children).forEach((tab, n) => tab.setAttribute('aria-pressed', String(n === index)))
    article.replaceChildren()
    for (const [title, body] of lessons[index][1]) {
      const row = document.createElement('section')
      const heading = document.createElement('h4')
      const paragraph = document.createElement('p')
      heading.textContent = title
      paragraph.textContent = body
      row.append(heading, paragraph)
      article.append(row)
    }
    article.scrollTop = 0
  }
  lessons.forEach(([title], index) => {
    const tab = document.createElement('button')
    tab.textContent = title
    tab.onclick = () => show(index)
    tabs.append(tab)
  })
  const close = dialog.querySelector('header button')
  icon(close, 'close', 'Close tutorial')
  close.onclick = () => dialog.close()
  show(0)
  dialog.showModal()
}
