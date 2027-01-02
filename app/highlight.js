// CodeMirror as all the editors of Belay use it, with the colours of the code taken from style.css.
import {HighlightStyle, basicSetup, syntaxHighlighting, tags} from '../vendor/belay-vendor.js'

const {definition, function: called, local, special} = tags
const colours = {
  keyword: [tags.keyword], define: [tags.definitionKeyword, tags.moduleKeyword, tags.operatorKeyword, tags.null], atom: [tags.atom, tags.bool, tags.url, tags.labelName],
  number: [tags.literal], string: [tags.string], escape: [tags.regexp, tags.escape, special(tags.string)], comment: [tags.comment], meta: [tags.meta],
  variable: [tags.variableName, tags.propertyName], defined: [definition(tags.variableName)], property: [definition(tags.propertyName)], local: [local(tags.variableName)],
  function: [called(definition(tags.variableName))], call: [called(tags.variableName), called(tags.propertyName)],
  type: [tags.typeName, tags.namespace], class: [tags.className, definition(tags.className)], invalid: [tags.invalid]
}
const style = HighlightStyle.define(Object.entries(colours).map(([name, tag]) => ({tag, color: `var(--code-${name})`})))

export const editorSetup = [basicSetup, syntaxHighlighting(style)]
