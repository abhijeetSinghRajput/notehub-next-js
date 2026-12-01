import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { toast } from "sonner";
import { useImageStore } from "@/app/stores/useImageStore";

// Paste (Ctrl+V) or drop image files straight into the editor:
// the file is uploaded to the gallery and inserted where it was pasted/dropped.
// A placeholder decoration marks the spot while uploading so the user can
// keep typing — its position is mapped through every edit.

export const ALLOWED_IMAGE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/svg+xml",
];

const uploadPluginKey = new PluginKey<DecorationSet>("imageUpload");

type UploadMeta =
  | { add: { id: object; pos: number } }
  | { remove: { id: object } };

function getImageFiles(list: FileList | null | undefined): File[] {
  if (!list) return [];
  return Array.from(list).filter((f) => f.type.startsWith("image/"));
}

function findPlaceholder(view: EditorView, id: object): number | null {
  const set = uploadPluginKey.getState(view.state);
  const found = set?.find(undefined, undefined, (spec) => spec.id === id);
  return found?.length ? found[0].from : null;
}

function createPlaceholder(): HTMLElement {
  const el = document.createElement("span");
  el.className =
    "inline-flex items-center gap-2 px-3 py-2 my-2 rounded-md bg-muted text-muted-foreground text-sm animate-pulse";
  el.textContent = "Uploading image…";
  return el;
}

async function uploadAndInsert(view: EditorView, files: File[], pos: number) {
  for (const file of files) {
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      toast.error("Only JPEG, PNG, WebP, GIF and SVG files are allowed");
      continue;
    }

    const id = {};
    view.dispatch(
      view.state.tr.setMeta(uploadPluginKey, { add: { id, pos } } as UploadMeta),
    );

    const image = await useImageStore.getState().uploadImage(file);

    // Editor may have been destroyed while uploading
    if (view.isDestroyed) return;

    const at = findPlaceholder(view, id);
    const tr = view.state.tr.setMeta(uploadPluginKey, {
      remove: { id },
    } as UploadMeta);

    if (image && at !== null) {
      const imageType = view.state.schema.nodes.image;
      if (imageType) {
        tr.replaceWith(at, at, imageType.create({ src: image.url }));
        pos = at + 1; // next image goes after this one
      }
    }
    view.dispatch(tr);
  }
}

export const ImageUploadExtension = Extension.create({
  name: "imageUpload",

  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: uploadPluginKey,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, set) {
            set = set.map(tr.mapping, tr.doc);
            const meta = tr.getMeta(uploadPluginKey) as UploadMeta | undefined;
            if (meta && "add" in meta) {
              const deco = Decoration.widget(meta.add.pos, createPlaceholder, {
                id: meta.add.id,
              });
              set = set.add(tr.doc, [deco]);
            } else if (meta && "remove" in meta) {
              set = set.remove(
                set.find(undefined, undefined, (spec) => spec.id === meta.remove.id),
              );
            }
            return set;
          },
        },
        props: {
          decorations(state) {
            return uploadPluginKey.getState(state);
          },

          handlePaste(view, event) {
            const files = getImageFiles(event.clipboardData?.files);
            if (!files.length) return false;
            // Images aren't allowed inside code blocks
            if (view.state.selection.$from.parent.type.spec.code) return false;

            event.preventDefault();
            const { tr } = view.state;
            if (!tr.selection.empty) view.dispatch(tr.deleteSelection());
            void uploadAndInsert(view, files, view.state.selection.from);
            return true;
          },

          handleDrop(view, event, _slice, moved) {
            if (moved) return false; // internal drag of existing content
            const files = getImageFiles(event.dataTransfer?.files);
            if (!files.length) return false;

            const coords = view.posAtCoords({
              left: event.clientX,
              top: event.clientY,
            });
            if (!coords) return false;

            event.preventDefault();
            void uploadAndInsert(view, files, coords.pos);
            return true;
          },
        },
      }),
    ];
  },
});
