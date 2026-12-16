import { parseApiKeys } from './api-keys';

describe('parseApiKeys', () => {
  it('associe chaque clé à son rôle', () => {
    const keys = parseApiKeys('cle-caisse:treasurer, cle-agent:agent ,cle-admin:admin');
    expect(keys.get('cle-caisse')).toBe('treasurer');
    expect(keys.get('cle-agent')).toBe('agent');
    expect(keys.get('cle-admin')).toBe('admin');
  });

  it('renvoie une liste vide quand la variable est absente', () => {
    expect(parseApiKeys(undefined).size).toBe(0);
    expect(parseApiKeys('').size).toBe(0);
  });

  it('refuse un rôle inconnu', () => {
    expect(() => parseApiKeys('cle:superuser')).toThrow('rôle inconnu');
  });

  it('refuse une entrée sans rôle', () => {
    expect(() => parseApiKeys('cle-sans-role')).toThrow('format attendu');
  });

  it('refuse une clé déclarée deux fois', () => {
    expect(() => parseApiKeys('cle:agent,cle:admin')).toThrow('déclarée deux fois');
  });
});
