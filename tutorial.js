export const lessons = [
  ['Project gallery', [
    ['Start here','Michi opens to the project gallery. All projects shows every project, including projects inside folders. Visible previews play their animations. In the editor, tap the grid button to return to the gallery.'],
    ['Create and import','Tap plus to name and create a canvas. Use Open to import a file as a separate project.'],
    ['Organize projects','Tap the folder with a plus to create a folder. Use the pencil to rename a project, the folder with an arrow to move it, or Duplicate to make an independent copy.'],
    ['Trash','Use the bin under a preview to move the project to Trash. Open the bin at the top to restore it to its original folder or permanently delete it and its recovery copies. Exported files are separate.']
  ]],
  ['Draw and navigate', [
    ['Desktop','Left drag draws. Hold the middle mouse button and drag anywhere on the canvas to pan. Right-click a transparent or translucent pixel to erase. Right-click an opaque pixel to pick its color and switch back from Eraser to Pencil. The eyedropper works the same way. Scroll to zoom around the pointer.'],
    ['iPad','Draw with Apple Pencil. One finger pans by default. In Settings set One finger to Draw to use your finger for tools. Pinch with two fingers to zoom. The eyedropper works with Pencil. Open the sidebar for the palette and optional pressure.'],
    ['Draw','Use Pencil (B), Eraser (E), Fill (G), Eyedropper (I), or straight Line (L). Rectangle (R) and Ellipse (O) have outline and filled modes. Use the diamond to toggle fill and the circle for a round brush. Tap the first button with little squares or press P for Pixel Perfect. It sets a one-pixel brush and removes doubled corners on freehand pencil and eraser strokes. Choosing a larger brush turns it off. The sidebar sets ink and size. The mirror buttons repeat a stroke or shape on the opposite side of the canvas. For example, switch on left and right, then draw one eye with the ellipse tool to make a matching pair. Pink markers show where the copies land. Tap the same button to turn it off. Turn both on for four-way symmetry. Guides stay out of exports. Pan (H) moves the canvas.']
  ]],
  ['Palettes and color', [
    ['My palettes','Tap the books beside Palette. Choose a saved palette or a preset and tap the checkmark to apply it without repainting your art. Use Map cel to palette beside the sun to recolor existing pixels. The active palette travels with the project. Named library entries live on this device. Export a copy for another device.'],
    ['Build and save','Tap plus at the top to start fresh. Choose a color or paste one or more six-digit hex codes, then tap plus beside the codes. Tap a swatch to select it, then use the pencil to replace it or trash to remove it. Enter a name and tap the disk to save. Saving under a different name creates another copy.'],
    ['Import and export','Tap the folder to open an image or a downloaded ACO, ACT, ASE, Aseprite, GPL, PAL, HEX or text palette. The bottom dropdown sets the export format. Tap download for a palette file or a PNG strip. ASE export is Adobe Swatch Exchange. Use GPL or PNG to share with Aseprite.'],
    ['Screenshots','Drag over just the swatches and leave the grid counts at zero for automatic grouping. For a regular chart, set columns and rows to average the inside of each cell. Tap the preview to reset the crop. Max colors controls automatic extraction from images.'],
    ['Shade suggestions','Choose a base color. Between the moon and sun, tap the left swatch for a darker shade or the right for a lighter one. Both come from your project palette. A dash means no shade exists on that side.'],
    ['Gradients','Choose the fading stripes, set your ink and the end swatch above the canvas, then drag. The gradient fills the layer on this frame or the selection. Settings offer linear or radial gradients, 2–64 steps, ordered dithering and Preserve alpha for shading existing pixels.'],
    ['Color effects','Tap the sparkles at the end of the options bar to preview adjustments on the active cel or selection. Try hue, saturation, brightness, contrast, grayscale, invert, sepia or posterize. Linked cels share edits.']
  ]],
  ['Layers and selections', [
    ['Layers','Use the plus to add a layer. The eye controls visibility. Arrows reorder layers. Protect a layer with the lock, or adjust its opacity. Duplicate layer copies its animation. Merge down combines both layers across every frame. Show and unlock both layers first. Rigged layers must be baked before merging.'],
    ['Make a selection','Choose Select (M), then choose the box, oval, freehand lasso or polygon at the top. Drag to draw a lasso. For a polygon tap corners, then the checkmark or the first corner. Q opens the freehand lasso. The wand (W) selects connected pixels in one color. The drop selects that color everywhere.'],
    ['Combine and refine','Tap plus, minus or overlapping squares to add, subtract or intersect. Tap the active mode again to replace. Shift adds and Alt subtracts while dragging. Use the sliders icon for color tolerance, sampling visible layers, global fill, inversion, growth, shrinking or a one-pixel border.'],
    ['Edit pixels','Paint or fill inside a selection. Move (V) drags it. Arrow keys nudge one pixel. Use the diagonal arrows to resize from the top left in whole pixels. Use the sliders for flips, clockwise rotation, copy, cut, paste in place or a new layer. Movement and rotation clip to the canvas. The X or Escape deselects. Delete clears selected pixels.'],
    ['Shortcuts','Use Ctrl or Command with A to select all, D to deselect, I to invert, C to copy, X to cut and V to paste. The studio clipboard keeps pixel positions between equal-sized frames and layers until you reload.'],
    ['History','Use Ctrl or Command + Z to undo and Ctrl or Command + Shift + Z to redo. Use the curved arrows on touch.']
  ]],
  ['Animation and rigging', [
    ['Frames','The plus adds a blank frame. Duplicate gives you independent cels. The chain shares existing cels. The trash icon deletes the active frame. Shift + Delete also works. Undo restores the frame and its keys. One frame must remain. The arrows move the frame earlier or later with its duration and keys. Comma and period step between frames. Timing changes duration or unlinks a cel. The onion toggles nearby frames. Open Timing to choose up to three frames on either side, adjust opacity or tint earlier frames rose and later frames mint. Playback hides the preview.'],
    ['Set pivots','Separate character parts onto layers. Open the rig menu and set the Parent. Use the pivot mode to position that layer’s joint with the mouse or Pencil.'],
    ['Pose','In pose mode, drag with the mouse or Pencil around the crosshair to rotate the selected part. The rotation is keyed on the current frame. Select another frame and key another pose. Play to preview. A parent rotates its attached children.'],
    ['Bake and export','Bake an editable copy to keep your rig and obtain separate raster cels. Export a transparent PNG of the current frame or a horizontal sprite sheet. PNG export keeps the palette order when all visible colors match your swatches and their opacity levels fit in 256 entries. Otherwise the file uses full color.']
  ]],
  ['3D to pixels', [
    ['Open and orbit','Use the cube icon to open the 3D workspace. Open a self-contained GLB with embedded textures. Drag the preview to orbit. Zoom and key light adjust the model in the frame.'],
    ['Capture editable pixels','Set width and height in pixels. Use the studio palette if you want fixed colors. Choose New layer for a matching canvas size or New canvas for a different size.'],
    ['Capture animation','Choose an embedded clip and scrub Time. New animated canvas samples the clip into editable frames. Keep the GLB separately.']
  ]],
  ['Files and recovery', [
    ['Autosave and recovery','Michi saves projects automatically. The Windows app stores them in app data. The web app uses this site’s IndexedDB storage, which can be cleared with browser site data. Use Recovery to access previous revisions.'],
    ['Export a project','Tap the disk button to export a portable .pixel file with layers, frame timing, and rig keys. On iPad, choose Save to Files in the share sheet when available, or look in Downloads. Open imports the file as a separate gallery project.'],
    ['Precision pixels','Tap the pixel-and-arrow button next to Open and choose a sprite. For paintings or photographs choose Illustration or photo. Start with 320 pixels on the long side and 48 colors. Try 480 for fine architecture. Use Precision pixels for artwork that already has a grid. Choose an Atlas preset for the gallery width and color limit. It keeps the original proportions and switches to Automatic colors. Leave Background on Keep to match the gallery. Grid scale starts at the automatic estimate. Slide to see the result live or enter exact dimensions. Increase dimensions to retain tiny details or decrease to combine fragments. Keep scenery intact with Keep. For a sprite on a plain backdrop choose Remove flat background. If the subject touches the edges, choose Sample from preview and tap the background color in the picture. Check for lost edges. On an open drawing, tap the wand beside Precision Pixels to remove a flat background from the current layer and frame. This separates a linked cel. Undo restores it. Choose a fixed palette to preview and import its swatches, or choose Custom and paste six-digit hex colors separated by commas or spaces. With Automatic, color limit 0 keeps sampled colors. Try 16–32 to smooth color noise. The checkmark creates a new editable canvas.'],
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
