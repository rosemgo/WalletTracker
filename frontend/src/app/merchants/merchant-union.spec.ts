import { TestBed } from '@angular/core/testing';
import { Observable, Subject, of, throwError } from 'rxjs';

import { MerchantRef, Merchants } from '../api/models';
import { WalletApi } from '../api/wallet-api';
import { MerchantChange, MerchantUnion } from './merchant-union';

/** Esercenti inventati: due bar si somigliano, uno è già unito a "Bar da Gino". */
const DATA: Merchants = {
  merchants: [
    { key: 'AMAZON', name: 'Amazon', movements: 12 },
    { key: 'BAR DA GINO', name: 'BAR DA GINO', movements: 5 },
    { key: 'BAR SPORT', name: 'BAR SPORT', movements: 1 },
    { key: 'FARMACIA DA VINCI', name: 'FARMACIA DA VINCI', movements: 2 },
  ],
  unions: [
    { id: 7, groupKey: 'BAR DA GINO', name: 'CHIOSCO GINO', intoName: 'BAR DA GINO' },
    { id: 8, groupKey: 'AMAZON', name: 'LIBRI ONLINE', intoName: 'Amazon' },
  ],
};

describe('MerchantUnion', () => {
  const calls: string[] = [];
  let answer: () => Observable<Merchants>;
  let unite: () => Observable<MerchantRef & { id: number }>;

  beforeEach(() => {
    calls.length = 0;
    answer = () => of(DATA);
    unite = () => of({ id: 9, key: 'BAR SPORT', name: 'BAR SPORT' });
    const fakeApi: Partial<WalletApi> = {
      merchants: () => answer(),
      uniteMerchants: (key: string, intoKey: string) => {
        calls.push(`unite ${key} ${intoKey}`);
        return unite();
      },
      separateMerchants: (id: number) => {
        calls.push(`separate ${id}`);
        return of(undefined);
      },
    };
    TestBed.configureTestingModule({
      imports: [MerchantUnion],
      providers: [{ provide: WalletApi, useValue: fakeApi }],
    });
  });

  async function render() {
    const fixture = TestBed.createComponent(MerchantUnion);
    fixture.componentRef.setInput('merchant', { key: 'BAR DA GINO', name: 'BAR DA GINO' });
    const changes: MerchantChange[] = [];
    fixture.componentInstance.changed.subscribe((c) => changes.push(c));
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    const choices = () =>
      Array.from(page.querySelectorAll<HTMLButtonElement>('button.choice')).map((b) =>
        b.textContent!.replace(/\s+/g, ' ').trim(),
      );
    const choose = async (text: string) => {
      Array.from(page.querySelectorAll<HTMLButtonElement>('button.choice'))
        .find((b) => b.textContent?.includes(text))!
        .click();
      await fixture.whenStable();
    };
    const open = async () => {
      (page.querySelector('button.link') as HTMLButtonElement).click();
      await fixture.whenStable();
    };
    return { fixture, page, changes, choices, choose, open };
  }

  it('shows the merchants already united, then the similar names, then the others; never itself', async () => {
    const { page, choices, open } = await render();
    await open();

    expect(page.querySelector('h2')?.textContent).toBe('Unisci «Bar da Gino» con…');
    expect(Array.from(page.querySelectorAll('h3')).map((h) => h.textContent)).toEqual([
      'Già uniti',
      'Nomi che si somigliano',
      'Tutti gli esercenti',
    ]);
    // "DA" è troppo corta per dire che la farmacia somiglia al bar.
    expect(choices()).toEqual([
      'Chiosco GinoSepara',
      'Bar Sport 1 movimento',
      'Amazon 12 movimenti',
      'Farmacia da Vinci 2 movimenti',
    ]);
  });

  it('the search narrows the list, and says when there is nothing', async () => {
    const { fixture, page, choices, open } = await render();
    await open();
    const search = page.querySelector('input') as HTMLInputElement;
    const type = async (text: string) => {
      search.value = text;
      search.dispatchEvent(new Event('input'));
      await fixture.whenStable();
    };
    await type('vinci');
    expect(choices()).toEqual(['Farmacia da Vinci 2 movimenti']);
    await type('zzz');
    expect(choices()).toEqual([]);
    expect(page.textContent).toContain('Nessun altro esercente con questo nome.');
  });

  it('uniting tells the page the new merchant; undo starts only when it is asked', async () => {
    const { page, changes, choose, open } = await render();
    await open();
    await choose('Bar Sport');

    expect(calls).toEqual(['unite BAR DA GINO BAR SPORT']);
    expect(changes[0].merchant).toEqual({ key: 'BAR SPORT', name: 'BAR SPORT' });
    expect(changes[0].text).toBe('«Bar da Gino» ora si conta con «Bar Sport».');
    expect(page.querySelector('.sheet-body')).toBeNull();

    changes[0].undo!.subscribe();
    expect(calls.at(-1)).toBe('separate 9');
  });

  it('separating keeps the merchant of the page', async () => {
    const { changes, choose, open } = await render();
    await open();
    await choose('Chiosco Gino');

    expect(calls).toEqual(['separate 7']);
    expect(changes[0]).toEqual({
      merchant: { key: 'BAR DA GINO', name: 'BAR DA GINO' },
      text: '«Chiosco Gino» è di nuovo un esercente a sé.',
      undo: null,
    });
  });

  it('two quick taps unite once', async () => {
    const slow = new Subject<MerchantRef & { id: number }>();
    unite = () => slow;
    const { choose, open } = await render();
    await open();
    await choose('Bar Sport');
    await choose('Amazon');
    expect(calls).toEqual(['unite BAR DA GINO BAR SPORT']);
  });

  it('the sheet opens when the merchants have arrived; an error is told next to the button', async () => {
    const slow = new Subject<Merchants>();
    answer = () => slow;
    const { fixture, page, open } = await render();
    await open();
    expect(page.querySelector('.sheet-body')).toBeNull();
    slow.next(DATA);
    await fixture.whenStable();
    expect(page.querySelector('.sheet-body')).not.toBeNull();

    answer = () => throwError(() => ({ status: 500 }));
    await open();
    expect(page.querySelector('.error')?.textContent).toContain(
      'Impossibile caricare gli esercenti',
    );
  });

  it('a refused union says why', async () => {
    unite = () => throwError(() => ({ error: { detail: 'Sono già lo stesso esercente.' } }));
    const { page, changes, choose, open } = await render();
    await open();
    await choose('Bar Sport');
    expect(page.querySelector('.error')?.textContent).toBe('Sono già lo stesso esercente.');
    expect(changes).toEqual([]);
  });
});
