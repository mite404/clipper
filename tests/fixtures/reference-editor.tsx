import { createRoot } from 'react-dom/client';
import { Infographics } from '../../src/Infographics';
import { useSlides } from '../../src/slides';

// Let the host replace the scene while a request is pending, without remounting the editor.
function Host() {
  const deck = useSlides();
  const slide = deck.current;
  return (
    <>
      {slide && (
        <button
          onClick={() => deck.edit(slide.id, (html) => html.replace('>Act</p>', '>Review</p>'))}
        >
          Revise in host
        </button>
      )}
      <main className="editor" data-mode="infographics">
        <Infographics deck={deck} library={null} />
      </main>
    </>
  );
}

/** Mount the editor in isolation so the test controls writes from its host. */
export function mount() {
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  createRoot(root).render(<Host />);
}
