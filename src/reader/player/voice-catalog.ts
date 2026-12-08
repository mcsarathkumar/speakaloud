// The shipped voice list, grouped as the voices themselves read: Character voices are named personas, Standard
// voices are plain first names. Ollama reports no language, accent or gender, so none is labelled here.
export type VoiceStyle = 'Character' | 'Standard' | 'Unlabelled'

const CHARACTER = new Set([
  'Azgorath', 'Captain Silas Blackwater', 'Fairy Godmother', 'Fennick the Young Elf', 'Grub the Ogre', 'Master Aldric',
  'Morwenna of the Deep', 'Old Mortlake', 'Sir Bramwell', 'The Snow Queen', 'The Thing Under the Stairs', 'Vyrmathrax the Ancient',
])
const STANDARD = new Set([
  'Alfie', 'Bryony', 'default', 'Delia', 'Easton', 'Edwin', 'Elodie-Rose', 'Everly', 'Freya', 'Hadley', 'Harper', 'Hugh', 'Imogen',
  'Juniper', 'Lottie', 'Maeve', 'Micah', 'Miles', 'Pippa', 'Preston', 'Russell', 'Spencer', 'Teddy', 'Toby', 'Trevor', 'Zoey',
])

export function styleOf(name: string): VoiceStyle {
  return CHARACTER.has(name) ? 'Character' : STANDARD.has(name) ? 'Standard' : 'Unlabelled'
}
