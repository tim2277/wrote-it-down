import personalMethod from './personal.js'
import dictionaryMethod from './dictionary.js'
import wordCharactersMethod from './word-characters.js'
import removeMethod from './remove.js'
import addMethod from './add.js'
import spellMethod from './spell.js'
import suggestMethod from './suggest.js'
import correctMethod from './correct.js'
const buffer = () => false
import affix from './util/affix.js'

export default NSpell

var proto = NSpell.prototype

proto.correct = correctMethod
proto.suggest = suggestMethod
proto.spell = spellMethod
proto.add = addMethod
proto.remove = removeMethod
proto.wordCharacters = wordCharactersMethod
proto.dictionary = dictionaryMethod
proto.personal = personalMethod

// Construct a new spelling context.
function NSpell(aff, dic) {
  var index = -1
  var dictionaries

  if (!(this instanceof NSpell)) {
    return new NSpell(aff, dic)
  }

  if (typeof aff === 'string' || buffer(aff)) {
    if (typeof dic === 'string' || buffer(dic)) {
      dictionaries = [{dic: dic}]
    }
  } else if (aff) {
    if ('length' in aff) {
      dictionaries = aff
      aff = aff[0] && aff[0].aff
    } else {
      if (aff.dic) {
        dictionaries = [aff]
      }

      aff = aff.aff
    }
  }

  if (!aff) {
    throw new Error('Missing `aff` in dictionary')
  }

  aff = affix(aff)

  this.data = Object.create(null)
  this.compoundRuleCodes = aff.compoundRuleCodes
  this.replacementTable = aff.replacementTable
  this.conversion = aff.conversion
  this.compoundRules = aff.compoundRules
  this.rules = aff.rules
  this.flags = aff.flags

  if (dictionaries) {
    while (++index < dictionaries.length) {
      if (dictionaries[index].dic) {
        this.dictionary(dictionaries[index].dic)
      }
    }
  }
}
