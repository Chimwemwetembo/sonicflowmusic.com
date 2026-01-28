import { supabase } from '../supabaseClient.js'
import path from 'path'
import fs from 'fs'

async function uploadSong(localfilepath, remotefileName) {
    try {
        const fileBuffer = fs.readFileSync(localfilepath)
        const { data, error } = await supabase.storage
            .from('songs')
            .upload(remotefileName, fileBuffer, {
                cacheControl: '3600',
                upsert: false,
                ContentType: 'audio/mpeg'
            })

        if (error) {
            console.error('upload faild', error.message)
        }
        else {
            console.log('uploaded filepath:', data.path)
        }
    }
    catch (error) {
        console.error('Error reading file:', error.message)
    }

    const localpath = path.resolve('./music/my_song.mp3')

    const remotefileName = `audio/${Date.now()}-my_first_song.mp3`

    uploadSong(localpath, remotefileName)
}