// Pip joins the party before the clubhouse guard encounter and boss.
if (demo_pip_recruited == 0)
{
    demo_pip_recruited = 1
    addplayer("pip.tem")
    mediaplay("sfx/demo-quest.wav", { track: "sfx", loop: 0 })
    quest_main_objective$ = "Push past the clubhouse guards with Pip and confront Darren inside."
    mwin("Pip: Hi! I'm Pip, rival school class of '24. Look, Darren's cape is honestly embarrassing all of us.")
    mwin("Rowan: You want to help get our mascot back?")
    mwin("Pip: Totally! I brought healing tonics and Hotfix! Let's go!")
    wait()
    mwincls()
    mwin("Pip joined the party!")
    wait()
    mwincls()
    eraseitem("source")
}
